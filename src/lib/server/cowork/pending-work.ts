import type { SupabaseClient } from '@supabase/supabase-js';

/** Which of the worker's queues have anything to take or to recover, across everyone. */
export type CoworkPendingWork = { runs: boolean; drafts: boolean; effects: boolean; searches: boolean; specialists: boolean };

const ALL: CoworkPendingWork = { runs: true, drafts: true, effects: true, searches: true, specialists: true };

/**
 * One read per queue before the worker asks person by person (claimForCoworkUsers). On 4 Dec 2026 an idle pass asked each of
 * nine people in each of five queues, one at a time: about nine seconds every minute with nothing to do, billed twice (the
 * scheduler that waits and the app that answers). Each read covers what its claim takes and what it recovers: a queued run or
 * one whose lease ran out, a pending draft or one stuck executing, an approved effect or a code job left executing, an approved
 * search or one stuck executing, a run waiting for its specialists. A read that fails says «there may be work», so the worker
 * asks as it did before.
 */
export async function coworkPendingWork(client: Pick<SupabaseClient, 'from'>, now = Date.now()): Promise<CoworkPendingWork> {
  try {
    const iso = (ms: number) => new Date(now - ms).toISOString();
    const nowIso = iso(0), stuck = iso(180_000), staleCode = iso(300_000);
    const any = async (read: () => PromiseLike<{ data: unknown[] | null; error: unknown }>) => {
      try {
        const { data, error } = await read();
        return Boolean(error) || (data || []).length > 0;
      } catch {
        return true;
      }
    };
    const [runs, drafts, effects, searches, specialists] = await Promise.all([
      any(() => client.from('cowork_runs').select('id').or(`status.eq.queued,and(status.eq.running,lease_expires_at.lt.${nowIso})`).limit(1)),
      any(() => client.from('cowork_draft_requests').select('run_id').or(`status.eq.pending,and(status.eq.executing,started_at.lt.${stuck})`).limit(1)),
      any(() => client.from('cowork_effect_proposals').select('run_id')
        .or(`status.eq.approved,and(kind.eq.code_execute,status.eq.executing,updated_at.lt.${staleCode})`).limit(1)),
      any(() => client.from('cowork_search_proposals').select('run_id')
        .or(`status.eq.approved,and(status.eq.executing,started_at.is.null),and(status.eq.executing,started_at.lt.${stuck})`).limit(1)),
      any(() => client.from('cowork_runs').select('id').eq('status', 'waiting_workers').limit(1)),
    ]);
    return { runs, drafts, effects, searches, specialists };
  } catch {
    return ALL;
  }
}
