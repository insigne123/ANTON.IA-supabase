import { nextCampaignMessage, type AudiencePerson, type BulkCampaign, type CampaignDelivery, type CampaignRecipient } from '@/lib/bulk-campaigns';
import { getSupabaseAdminClient } from '@/lib/server/supabase-admin';
import { getCampaignAttempts, recordCampaignAttempt, sendTrackedCampaignMessage } from '@/lib/server/bulk-campaign-attempts';
import { loadAudienceForScope } from '@/lib/server/bulk-campaign-audience';
import { CONFIRMED_SEND_COPY, attemptsConfirmedSent, campaignAttemptAllowsRetry, withConfirmedSends, withSentAttemptsAsDeliveries, type CampaignAttempt } from '@/lib/bulk-campaign-attempts';
import { recipientEligibility, type RecipientEligibility } from '@/lib/bulk-campaign-eligibility';
import { isSendingTime } from '@/lib/send-calendar';

export type BulkWorkerDependencies = {
  list: () => Promise<BulkCampaign[]>;
  deliveries: (campaign: BulkCampaign) => Promise<CampaignDelivery[]>;
  send: typeof sendTrackedCampaignMessage;
  attempts: (campaign: BulkCampaign) => Promise<CampaignAttempt[]>;
  touch: (campaign: BulkCampaign) => Promise<void>;
  now: () => number;
  /** Whether an email may go out on its own at this moment (send-calendar.ts): outside it nothing is tried or held, and it waits for
   * the next working day. Absent in a send a person asks for («Enviar correos disponibles»), which goes when they say. */
  sendingTime?: (now: number) => boolean;
  /** 4.1: espaciado minimo entre envios del mismo lote Cowork, en minutos.
   * Ausente en dependencias heredadas: sin fila de lote no hay espaciado. */
  batchSpacing?: (campaign: BulkCampaign) => Promise<number>;
  /** The current audience of the campaign's owner, read once per campaign and only when something is due. Ausente en
   * dependencias heredadas: sin audiencia no hay revisión previa (the sender's guards still run). */
  audience?: (campaign: BulkCampaign) => Promise<AudiencePerson[]>;
  /** Holds one message for review when the audience no longer allows it, so it is not retried on every pass. */
  hold?: (campaign: BulkCampaign, message: CampaignRecipient['messages'][number], check: Extract<RecipientEligibility, { ok: false }>) => Promise<void>;
  /** Records as sent a message whose send was confirmed after its attempt (an Outlook send, reconciled later). */
  confirm?: (campaign: BulkCampaign, draftId: string) => Promise<void>;
};
export function bulkWorkerDependencies(): BulkWorkerDependencies {
  const admin = getSupabaseAdminClient();
  return {
    now: Date.now, send: sendTrackedCampaignMessage,
    attempts: campaign => getCampaignAttempts(admin, campaign),
    audience: campaign => loadAudienceForScope({ client: admin, organizationId: campaign.organization_id }),
    hold: (campaign, message, check) => recordCampaignAttempt(campaign, message.draftId, 'attention', check.code, check.message, null),
    confirm: (campaign, draftId) => recordCampaignAttempt(campaign, draftId, 'sent', 'sent', CONFIRMED_SEND_COPY, null),
    async list() {
      // Touching attempted batches rotates the queue so one failing campaign cannot starve others.
      const { data, error } = await admin.from('bulk_campaigns').select('*').eq('status', 'approved').order('updated_at').order('id').limit(20);
      if (error) throw error;
      return data || [];
    },
    async deliveries(campaign) {
      const ids = campaign.recipients.flatMap(person => person.messages.map(message => message.draftId));
      const { data, error } = await admin.from('outbound_dispatches').select('draft_id,status,completed_at,error_message')
        .eq('organization_id', campaign.organization_id).eq('user_id', campaign.user_id).in('draft_id', ids).limit(1000);
      if (error) throw error;
      return data || [];
    },
    async touch(campaign) {
      const { error } = await admin.from('bulk_campaigns').update({ updated_at: new Date().toISOString() }).eq('id', campaign.id).eq('status', 'approved');
      if (error) throw error;
    },
    async batchSpacing(campaign) {
      const { data, error } = await admin.from('cowork_send_batches')
        .select('spacing_minutes').eq('organization_id', campaign.organization_id).eq('campaign_id', campaign.id).maybeSingle();
      if (error) throw error;
      if (!data) return 0;
      const minutes = Number((data as { spacing_minutes?: unknown }).spacing_minutes || 0);
      return Number.isFinite(minutes) && minutes > 0 ? Math.min(minutes, 24 * 60) : 0;
    },
  };
}

/** The scheduled run: what is due goes out on its own, so only on working days and hours. */
export const scheduledWorkerDependencies = (): BulkWorkerDependencies => ({ ...bulkWorkerDependencies(), sendingTime: isSendingTime });

export async function runBulkCampaignWorker(deps: BulkWorkerDependencies = bulkWorkerDependencies(), budgetMs = 45000, maxAttempts = 20) {
  const started = deps.now();
  const summary = { attempted: 0, sent: 0, deferred: 0, attention: 0, held: 0, campaigns: 0 };
  for (const campaign of await deps.list()) {
    if (deps.now() - started >= budgetMs || summary.attempted >= maxAttempts) break;
    if (campaign.status !== 'approved' || !campaign.approved_at) continue;
    summary.campaigns++;
    try {
      let audience: Map<string, AudiencePerson> | null = null;
      const loaded = await deps.attempts(campaign);
      const dispatched = await deps.deliveries(campaign);
      // A send confirmed after its attempt (Outlook, reconciled later) gets its success marker here, before retention can
      // remove the dispatch that proves it.
      for (const attempt of attemptsConfirmedSent(loaded, dispatched)) {
        try { await deps.confirm?.(campaign, attempt.draft_id); } catch { summary.attention++; }
      }
      // At night, on a weekend or on a holiday only the confirmations above are worked on.
      if (deps.sendingTime && !deps.sendingTime(deps.now())) continue;
      const attempts = withConfirmedSends(loaded, dispatched);
      const deliveries = withSentAttemptsAsDeliveries(dispatched, attempts);
      const spacingMinutes = deps.batchSpacing ? await deps.batchSpacing(campaign) : 0;
      {
        if (spacingMinutes > 0) {
          const lastSent = deliveries
            .filter(delivery => delivery.status === 'sent' && delivery.completed_at)
            .map(delivery => Date.parse(String(delivery.completed_at)))
            .filter(timestamp => Number.isFinite(timestamp));
          if (lastSent.length && deps.now() - Math.max(...lastSent) < spacingMinutes * 60000) continue;
        }
      }
      for (const person of campaign.recipients) {
        if (deps.now() - started >= budgetMs || summary.attempted >= maxAttempts) break;
        const next = nextCampaignMessage(person, deliveries, campaign.approved_at, deps.now());
        if (!next || next.state !== 'ready') continue;
        if (!campaignAttemptAllowsRetry(attempts.find(value => value.draft_id === next.message.draftId), deps.now())) continue;
        if (deps.audience) {
          audience ??= new Map((await deps.audience(campaign)).map(value => [value.email.trim().toLowerCase(), value]));
          const check = recipientEligibility(audience.get(person.email.trim().toLowerCase()), next.index, campaign.definition.criteria, deps.now());
          if (!check.ok) {
            summary.held++;
            try { await deps.hold?.(campaign, next.message, check); } catch { summary.attention++; }
            continue;
          }
        }
        summary.attempted++;
        try {
          const result = await deps.send(campaign, next.message);
          if (result.status === 'sent') {
            summary.sent++;
            if (spacingMinutes > 0) break;
          }
          else if (result.status === 'deferred') { summary.deferred++; break; }
          else { summary.attention++; if (spacingMinutes > 0) break; }
        } catch { summary.attention++; if (spacingMinutes > 0) break; }
      }
    } catch { summary.attention++; }
    finally {
      try { await deps.touch(campaign); } catch { summary.attention++; }
    }
  }
  return summary;
}
