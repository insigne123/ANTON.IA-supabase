import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const compiled = ts.transpileModule(readFileSync('src/lib/server/bulk-campaign-sender.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
class Deferred extends Error { constructor(message: string, public options: any) { super(message); } }
function harness(options: { opens?: boolean; replay?: boolean; paused?: boolean; suppressed?: boolean; suppressionError?: boolean; tokenMissing?: boolean; quota?: boolean; changed?: boolean; provider?: string; repliedAfterRefresh?: boolean; batch?: boolean; slot?: boolean; slotError?: boolean } = {}) {
  const calls: string[] = [], providerOptions: any[] = [];
  const message = { draftId: 'draft', versionId: 'version', subject: 'Aprobado', body: 'Contenido aprobado', delayDays: 0 };
  const campaign = { id: 'campaign', organization_id: 'org', user_id: 'owner', review_hash: 'hash', definition: { provider: options.provider || 'google' }, recipients: [{ company: 'Acme', messages: [message] }] };
  const query: any = { select() { return this; }, eq() { return this; }, single: async () => ({ data: { status: options.paused ? 'paused' : 'approved', review_hash: 'hash' } }) };
  const modules: Record<string, any> = {
    '@/lib/server/supabase-admin': { getSupabaseAdminClient: () => ({ from: () => query, rpc: async () => { calls.push('slot'); return { data: options.slot !== false, error: options.slotError ? new Error('offline') : null }; } }) },
    '@/lib/server/campaign-send-guards': {
      findCompanyReply: async () => { calls.push('reply'); return { stopped: options.repliedAfterRefresh && calls.includes('refresh') }; },
      findNegotiationHold: async () => ({ held: false }),
      findExcludedDomain: async () => { calls.push('excluded'); return { blocked: false }; },
      findPersonFrequencyHold: async () => { calls.push('frequency'); return { held: false }; },
      coworkBatchForCampaign: async () => options.batch ? { company_stagger: true } : null,
      findCompanySendToday: async () => ({ collided: false }),
    },
    '@/lib/cowork/send-cadence': { companyKeysFor: () => ({ keys: ['domain:example.com'] }), santiagoDayBounds: () => ({ start: '2026-09-22T03:00:00Z' }), msUntilNextSantiagoDay: () => 86400000 },
    '@/lib/server/messaging-drafts': { getCurrentMessagingDraftVersionV1: async () => ({ versionId: options.changed ? 'changed' : 'version' }) },
    '@/lib/messaging-contracts': {
      resolveApprovedEmailSendV1: () => ({ to: 'ana@example.com', subject: message.subject, text: message.body, html: null }),
      createMessagingSendMetadataV1: (_draft: unknown, metadata: any) => { assert.equal(metadata.idempotencyKey, 'bulk:campaign:draft'); return metadata; },
    },
    '@/lib/email-outbound': { prepareOutboundEmail: () => ({ text: message.body, html: '<p>Contenido aprobado</p>' }), validateOutboundEmail: () => ({ ok: true }) },
    '@/lib/server/email-signature': { readSendSignature: async (_client: unknown, userId: string, provider: string) => {
      assert.equal(userId, 'owner'); assert.equal(provider, options.provider || 'google'); return null;
    } },
    '@/lib/unsubscribe-helpers': { generateUnsubscribeLink: () => 'https://example.test/unsubscribe' },
    '@/lib/server/privacy-subject-data': { isEmailSuppressedForScope: async () => { calls.push('privacy'); if (options.suppressionError) throw new Error('db unavailable'); return options.suppressed; } },
    '@/lib/services/token-service': { tokenService: { getToken: async () => { calls.push('token'); return options.tokenMissing ? null : { refresh_token: 'fixture' }; } } },
    '@/lib/server-auth-helpers': { refreshGoogleToken: async () => { calls.push('refresh'); return { access_token: 'fixture' }; }, refreshMicrosoftToken: async () => { calls.push('refresh'); return { access_token: 'fixture' }; } },
    '@/lib/server/token-crypto': {},
    '@/lib/server/open-tracking': { campaignOpenTracking: async (_client: unknown, organizationId: string, dispatchId: string) => {
      assert.equal(organizationId, 'org'); return options.opens ? { trackingDispatchId: dispatchId, trackLinks: false } : {};
    } },
    '@/lib/server/daily-quota-store': { getEffectiveDailyQuotaLimits: async () => ({ contact: 10 }), reserveOutboundContactQuota: async () => { calls.push('quota'); return { allowed: options.quota !== false }; } },
    '@/lib/server-email-sender': Object.fromEntries(['sendGmail', 'sendOutlook'].map(name => [name, async (_token: string, to: string, subject: string, _html: string, sent: any) => {
      assert.equal(to, 'ana@example.com'); assert.equal(subject, message.subject); calls.push(name); providerOptions.push(sent); return { id: 'receipt' };
    }])),
    '@/lib/server/outbound-dispatch': { OutboundPreProviderDeferredError: Deferred, dispatchOutboundMessage: async ({ provider }: any) => {
      calls.push('claim'); if (options.replay) return { status: 'sent', replayed: true };
      return provider.send({ dispatchId: 'dispatch' });
    } },
  };
  const exports: any = {};
  new Function('require', 'exports', 'process', compiled)((name: string) => {
    if (!(name in modules)) throw new Error(`Unmocked dependency ${name}`);
    return modules[name];
  }, exports, { env: { BULK_CAMPAIGNS_ENABLED: 'true' } });
  return { calls, providerOptions, send: () => exports.sendBulkCampaignMessage(campaign, message) };
}

test('background sender uses approved content and reserves quota after durable claim for both providers', async t => {
  for (const provider of ['google', 'outlook']) {
    const { calls, send } = harness({ provider });
    assert.equal((await send()).outcome, 'accepted');
    assert.deepEqual(calls, ['claim', 'token', 'refresh', 'quota', 'privacy', 'reply', 'excluded', 'frequency', provider === 'google' ? 'sendGmail' : 'sendOutlook']);
  }
});
test('a campaign email carries the open pixel only where the organization measures opens, and never rewrites links', async () => {
  for (const provider of ['google', 'outlook']) {
    const on = harness({ provider, opens: true }); await on.send();
    assert.equal(on.providerOptions[0].trackingDispatchId, 'dispatch'); assert.equal(on.providerOptions[0].trackLinks, false);
    const off = harness({ provider }); await off.send();
    assert.equal('trackingDispatchId' in off.providerOptions[0], false);
  }
});
test('replay, pause, changed version, suppression and quota never invoke an email provider', async t => {
  for (const options of [{ replay: true }, { paused: true }, { suppressed: true }, { quota: false }]) {
    const { calls, send } = harness(options); await send();
    assert.equal(calls.some(value => value.startsWith('send')), false);
  }
  const changed = harness({ changed: true }); await assert.rejects(changed.send(), /REVIEW_CHANGED/); assert.deepEqual(changed.calls, []);
});
test('pre-provider privacy and connection failures defer instead of reporting ambiguous delivery', async t => {
  for (const options of [{ suppressionError: true }, { tokenMissing: true }]) {
    const { calls, send } = harness(options);
    await assert.rejects(send(), error => error instanceof Deferred);
    if (options.tokenMissing) assert.equal(calls.includes('quota'), false);
    assert.equal(calls.some(value => value.startsWith('send')), false);
  }
});

test('reply arriving during refresh blocks the provider; unavailable or denied slot fails closed', async () => {
  for (const options of [{ repliedAfterRefresh: true }, { batch: true, slot: false }, { batch: true, slotError: true }]) {
    const fixture = harness(options);
    if (options.slotError) await assert.rejects(fixture.send(), error => error instanceof Deferred);
    else assert.notEqual((await fixture.send()).outcome, 'accepted');
    assert.equal(fixture.calls.some(call => call.startsWith('send')), false);
  }
  const allowed = harness({ batch: true });
  assert.equal((await allowed.send()).outcome, 'accepted');
  assert.deepEqual(allowed.calls.slice(-2), ['slot', 'sendGmail']);
});
