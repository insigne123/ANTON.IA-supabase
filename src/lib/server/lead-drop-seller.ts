import type { SupabaseClient } from '@supabase/supabase-js';
import type { CoworkUserContext } from '@/lib/cowork/decision-context';
import { companyServicesFor, companyServicesPicked } from '@/lib/profile/company-profile';
import { readCompanyFields } from '@/lib/server/company-profile';
import type { DropSeller } from '@/lib/server/lead-drop-writer';

/**
 * What the writer of one person's emails (lead-drop-writer.ts) knows of whoever sells, for a recommended contact and for each
 * recipient of a campaign: what Cowork knows, plus the customers the profile says
 * may be named and the problems it says it solves, which Cowork's context does not carry. The services, the proofs and the reasons to
 * choose them come whole from the company's profile when there is one (30 Dec 2026): Cowork's context keeps the first six services,
 * cut at 120 letters, so a company of thirteen never offered the ones after them to whoever they were for.
 */
export async function dropSellerOf(client: SupabaseClient, scope: { organizationId: string; userId: string }, context: CoworkUserContext | null): Promise<DropSeller | null> {
  if (!context) return null;
  const [company, profile]: any[] = await Promise.all([
    readCompanyFields(client, scope.organizationId).catch(() => null),
    Promise.resolve(client.from('profiles').select('signatures').eq('id', scope.userId).maybeSingle()).catch(() => null),
  ]);
  const own = (profile?.data?.signatures?.profile_extended ?? {}) as Record<string, unknown>;
  const lines = (value: unknown, by: RegExp, max = 6) => String(value || '').split(by).map(entry => entry.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, max);
  const whole = (value: string[], short: string[] | undefined) => (value.length ? value : short);
  return {
    fullName: context.fullName, jobTitle: context.jobTitle, companyName: context.companyName, offer: context.offer, sector: context.sector,
    services: whole(company?.services ? companyServicesFor(company, companyServicesPicked(profile?.data)).slice(0, 14) : [], context.services),
    proofPoints: whole(lines(company?.proofPoints, /\n/, 8), context.proofPoints), differentiators: whole(lines(company?.differentiators, /\n/, 8), context.differentiators),
    referenceClients: lines(company?.referenceClients || own.referenceClients, /\n|;|,/), painPoints: lines(company?.painPoints || own.painPoints, /\n|;/),
    inOwnWords: context.idealCustomer?.inOwnWords ?? null, teamInOwnWords: context.idealCustomer?.teamInOwnWords ?? null,
  };
}
