import assert from 'node:assert/strict';
import test from 'node:test';
import { recordDispatchTrackingEvent } from './email-tracking-events';
import { memory } from './goals-alerts-test-fixtures';

function clientFixture() {
  const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
  const values: Record<string, any> = {
    outbound_dispatches: { id: '00000000-0000-4000-8000-000000000001', organization_id: 'org', user_id: 'user', provider: 'gmail', provider_message_id: 'message-exact', status: 'sent', metadata: {} },
    contacted_leads: { id: 'contact-exact', lead_id: 'lead', mission_id: null, provider: 'gmail', thread_key: 'thread-key', opened_at: null, click_count: 3, engagement_score: 5 },
  };
  return {
    calls,
    from(table: string) {
      const query: any = {
        select(...args: unknown[]) { calls.push({ table, method: 'select', args }); return this; },
        eq(...args: unknown[]) { calls.push({ table, method: 'eq', args }); return this; },
        is(...args: unknown[]) { calls.push({ table, method: 'is', args }); return this; },
        update(...args: unknown[]) { calls.push({ table, method: 'update', args }); return this; },
        insert(...args: unknown[]) { calls.push({ table, method: 'insert', args }); return Promise.resolve({ error: null }); },
        order() { return this; },
        limit() { return this; },
        maybeSingle() { return Promise.resolve({ data: values[table], error: null }); },
        then(resolve: (value: unknown) => unknown) { return Promise.resolve({ data: null, error: null }).then(resolve); },
      };
      return query;
    },
  };
}

test('tracking events resolve exact sent dispatch to exact provider message row', async () => {
  const client = clientFixture();
  const result = await recordDispatchTrackingEvent(client, { dispatchKey: '00000000-0000-4000-8000-000000000001', kind: 'email_clicked', destination: 'https://example.test/path' });
  assert.deepEqual(result, { tracked: true, contactedId: 'contact-exact', firstOpen: false });
  assert.ok(client.calls.some(call => call.table === 'contacted_leads' && call.method === 'eq' && call.args[0] === 'message_id' && call.args[1] === 'message-exact'));
  const event = client.calls.find(call => call.table === 'email_events' && call.method === 'insert')?.args[0] as any;
  assert.equal(event.contacted_id, 'contact-exact');
  assert.equal(event.message_id, 'message-exact');
  assert.equal(event.event_source, 'dispatch_tracking');
  const update = client.calls.find(call => call.method === 'update')?.args[0] as any;
  assert.equal('delivery_status' in update, false);
  assert.equal('evaluation_status' in update, false);
});

test('tracking ignores arbitrary or malformed public dispatch keys', async () => {
  const client = clientFixture();
  assert.deepEqual(await recordDispatchTrackingEvent(client, { dispatchKey: 'x', kind: 'email_opened' }), { tracked: false });
  assert.equal(client.calls.length, 0);
});

test('an open of the sender or of a mail filter is not the recipient\'s, and a real one is still recorded after it', async () => {
  const SENT = Date.parse('2026-12-30T14:00:00Z');
  const people = ['ana@uno.example', 'luis@dos.example', 'eva@tres.example', 'leo@tres.example'];
  const store = () => memory({
    outbound_dispatches: people.map((_, index) => ({ id: `dispatch-000${index}`, idempotency_key: `dispatch-000${index}`, organization_id: 'org', user_id: 'sender', provider_message_id: `m${index}`, status: 'sent', completed_at: new Date(SENT).toISOString() })),
    contacted_leads: people.map((email, index) => ({ id: `c${index}`, email, organization_id: 'org', user_id: 'sender', provider: 'outlook', message_id: `m${index}`, opened_at: null, last_interaction_at: '2026-12-30T14:00:00.000Z' })),
    email_events: [],
  });
  const open = (db: ReturnType<typeof store>, index: number, seconds: number) => recordDispatchTrackingEvent(db.client, { dispatchKey: `dispatch-000${index}`, kind: 'email_opened', now: SENT + seconds * 1000 });
  const opened = (db: ReturnType<typeof store>) => db.tables.contacted_leads.filter(row => row.opened_at).map(row => row.id);

  const filter = store();
  assert.deepEqual(await open(filter, 0, 15), { tracked: false });
  assert.deepEqual(opened(filter), [], 'seconds after sending it is a filter');
  assert.equal((await open(filter, 0, 900)).tracked, true);
  assert.deepEqual(opened(filter), ['c0']);

  const folder = store();
  for (const [index, seconds] of [[0, 600], [1, 602], [2, 604]] as const) await open(folder, index, seconds);
  assert.deepEqual(opened(folder), [], 'different companies seconds apart: the sender in «Enviados»');
  assert.equal(folder.tables.contacted_leads[0].last_interaction_at, '2026-12-30T14:00:00.000Z', 'as it was');
  assert.deepEqual(folder.tables.email_events.map(event => event.event_type), ['sender_opened', 'sender_opened', 'sender_opened']);
  assert.equal((await open(folder, 1, 3600)).tracked, true);
  assert.deepEqual(opened(folder), ['c1'], 'the recipient later on');

  const people2 = store();
  await open(people2, 2, 600); await open(people2, 3, 605); await open(people2, 0, 700);
  assert.deepEqual(opened(people2), ['c0', 'c2', 'c3'], 'two colleagues together, and another company later');
});
