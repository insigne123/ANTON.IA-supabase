import assert from 'node:assert/strict';
import test from 'node:test';
import { coworkPendingWork } from './pending-work';

type Read = { table: string; or?: string; eq?: [string, string] };
// A client whose tables answer with the rows given, recording what each read asked.
function client(rows: Record<string, unknown[] | Error>, reads: Read[] = []) {
  return {
    from(table: string) {
      const read: Read = { table };
      reads.push(read);
      const query = {
        select: () => query,
        or: (filter: string) => { read.or = filter; return query; },
        eq: (column: string, value: string) => { read.eq = [column, value]; return query; },
        limit: async () => {
          const answer = rows[table + (read.eq ? `:${read.eq[1]}` : '')] ?? rows[table] ?? [];
          if (answer instanceof Error) throw answer;
          return { data: answer, error: null };
        },
      };
      return query;
    },
  } as any;
}

test('an idle pass finds nothing to take in any queue, with one read per queue', async () => {
  const reads: Read[] = [];
  const now = Date.parse('2026-12-04T15:00:00.000Z');
  assert.deepEqual(await coworkPendingWork(client({}, reads), now), { runs: false, drafts: false, effects: false, searches: false, specialists: false });
  assert.equal(reads.length, 5);
  const or = (table: string) => reads.filter(read => read.table === table && read.or).map(read => read.or);
  assert.deepEqual(or('cowork_runs'), ['status.eq.queued,and(status.eq.running,lease_expires_at.lt.2026-12-04T15:00:00.000Z)'], 'a run whose lease ran out is recovered by its claim');
  assert.deepEqual(or('cowork_draft_requests'), ['status.eq.pending,and(status.eq.executing,started_at.lt.2026-12-04T14:57:00.000Z)']);
  assert.deepEqual(or('cowork_effect_proposals'), ['status.eq.approved,and(kind.eq.code_execute,status.eq.executing,updated_at.lt.2026-12-04T14:55:00.000Z)']);
  assert.deepEqual(or('cowork_search_proposals'),
    ['status.eq.approved,and(status.eq.executing,started_at.is.null),and(status.eq.executing,started_at.lt.2026-12-04T14:57:00.000Z)']);
  assert.ok(reads.some(read => read.table === 'cowork_runs' && read.eq?.[1] === 'waiting_workers'));
});

test('each queue with something in it is asked, and a read that fails says there may be work', async () => {
  assert.deepEqual(await coworkPendingWork(client({ cowork_runs: [{ id: 'r1' }], 'cowork_runs:waiting_workers': [], cowork_search_proposals: [{ run_id: 'r2' }] })),
    { runs: true, drafts: false, effects: false, searches: true, specialists: false });
  assert.deepEqual(await coworkPendingWork(client({ cowork_draft_requests: new Error('timeout') })),
    { runs: false, drafts: true, effects: false, searches: false, specialists: false });
  assert.deepEqual(await coworkPendingWork({ from() { throw new Error('no client'); } } as any),
    { runs: true, drafts: true, effects: true, searches: true, specialists: true }, 'the worker asks as before');
});
