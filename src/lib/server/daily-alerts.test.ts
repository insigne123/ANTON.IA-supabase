import assert from 'node:assert/strict';
import test from 'node:test';

import { deliverDailyAlert, readAlertFacts, readAlertsEmail, saveAlertsEmail } from './daily-alerts';
import { memory } from './goals-alerts-test-fixtures';
import { readDropLink } from './lead-drop-link';

const ORG = 'org-1';
const SCOPE = { organizationId: ORG, userId: 'u-ana' };
const TUESDAY = new Date('2026-10-20T11:30:00.000Z'); // 08:30 in Chile
const WEDNESDAY = new Date('2026-10-21T11:30:00.000Z');
const reply = (id: string, at: string, extra: Record<string, unknown> = {}) => ({ id, organization_id: ORG, user_id: 'u-ana', email: `${id}@empresa.cl`, name: `Persona ${id}`,
  company: 'Retail Sur', reply_intent: 'positive', replied_at: at, conversation_resolved_at: null, conversation_outbound_at: null, sent_at: '2026-10-10T12:00:00Z', data: {}, ...extra });
const seed = () => ({
  organization_members: [{ organization_id: ORG, user_id: 'u-ana', role: 'member' }],
  profiles: [{ id: 'u-ana', full_name: 'Ana Soto', email: 'ana@axis.cl', signatures: {} }],
  contacted_leads: [reply('r-old', '2026-10-16T15:00:00Z')],
  enriched_leads: [] as any[],
  outbound_dispatches: [] as any[],
  lead_research_jobs: [] as any[],
  commercial_opportunities: [] as any[],
  opportunity_work: [] as any[],
});
const UNIQUE = { daily_alerts: ['organization_id', 'user_id', 'alert_date'] };
const sender = () => {
  const sent: any[] = [];
  return { sent, send: async (input: any) => { sent.push(input); return { ok: true as const }; } };
};
const deps = (send: any, extra = {}) => ({ send, appUrl: 'https://app.antonia.ai', opportunities: 'none' as const, goalReminders: true, ...extra });

test('the alerts are on unless the person turned them off', async () => {
  assert.equal(readAlertsEmail(null), true);
  assert.equal(readAlertsEmail({ daily_alerts: { email: true } }), true);
  assert.equal(readAlertsEmail({ daily_alerts: { email: false } }), false);
  const { client, tables } = memory(seed());
  await saveAlertsEmail(client, 'u-ana', false);
  assert.deepEqual(tables.profiles[0].signatures, { daily_alerts: { email: false } });
});

test('a day with nothing concrete is kept as quiet and sends nothing', async () => {
  const { client, tables } = memory(seed(), { unique: UNIQUE });
  const { sent, send } = sender();
  // The old reply is still waiting, but it came before the window: alone it is not a reason to write.
  assert.deepEqual(await deliverDailyAlert(client, SCOPE, { ...deps(send), now: TUESDAY }), { status: 'quiet' });
  assert.equal(sent.length, 0);
  assert.equal(tables.daily_alerts[0].status, 'quiet');
  assert.equal(tables.daily_alerts[0].alert_date, '2026-10-20');
});

test('a new reply is sent once, from the window of the last alert', async () => {
  const data = seed();
  data.contacted_leads.push(reply('r-new', '2026-10-19T22:00:00Z'));
  const { client, tables } = memory(data, { unique: UNIQUE });
  const { sent, send } = sender();
  assert.deepEqual(await deliverDailyAlert(client, SCOPE, { ...deps(send), now: TUESDAY }), { status: 'sent' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'ana@axis.cl');
  assert.equal(sent[0].subject, 'Te respondió Persona r-new');
  assert.match(sent[0].text, /Hola, Ana\./);
  assert.match(sent[0].text, /Te espera 1 respuesta de días anteriores/);
  assert.equal(tables.daily_alerts[0].status, 'sent');
  assert.ok(tables.daily_alerts[0].emailed_at);
  // The scheduler runs again the same morning: nothing more.
  assert.deepEqual(await deliverDailyAlert(client, SCOPE, { ...deps(send), now: TUESDAY }), { status: 'already_sent' });
  assert.equal(sent.length, 1);
  // Wednesday: the reply of Monday is no longer new.
  tables.daily_alerts[0].created_at = TUESDAY.toISOString();
  assert.deepEqual(await deliverDailyAlert(client, SCOPE, { ...deps(send, { goalReminders: false }), now: WEDNESDAY }), { status: 'quiet' });
});

test('a failed send is kept with its error, and the alerts off keep it unsent', async () => {
  const data = seed();
  data.contacted_leads.push(reply('r-new', '2026-10-19T22:00:00Z'));
  const { client, tables } = memory(data, { unique: UNIQUE });
  const failing = async () => ({ ok: false as const, error: 'Conecta Gmail u Outlook en «Conexiones» para recibirlo por correo.' });
  assert.deepEqual(await deliverDailyAlert(client, SCOPE, { ...deps(failing), now: TUESDAY }), { status: 'failed' });
  assert.equal(tables.daily_alerts[0].status, 'failed');
  assert.match(tables.daily_alerts[0].email_error, /Conecta Gmail/);

  const off = seed();
  off.profiles[0].signatures = { daily_alerts: { email: false } };
  off.contacted_leads.push(reply('r-new', '2026-10-19T22:00:00Z'));
  const quiet = memory(off, { unique: UNIQUE });
  const { sent, send } = sender();
  assert.deepEqual(await deliverDailyAlert(quiet.client, SCOPE, { ...deps(send), now: TUESDAY }), { status: 'stored' });
  assert.equal(sent.length, 0);
});

test('another run that stored the alert first wins: no second email', async () => {
  const data = seed();
  data.contacted_leads.push(reply('r-new', '2026-10-19T22:00:00Z'));
  const { client, tables } = memory(data, { unique: UNIQUE });
  tables.daily_alerts.push({ organization_id: ORG, user_id: 'u-ana', alert_date: '2026-10-20', status: 'sent', created_at: TUESDAY.toISOString() });
  // When this run looked, the other run's row was not there yet; it is when this run inserts.
  const from = client.from;
  let looked = false;
  client.from = (name: string) => {
    if (name !== 'daily_alerts' || looked) return from(name);
    looked = true;
    return from(name).eq('alert_date', 'not yet');
  };
  const { sent, send } = sender();
  assert.deepEqual(await deliverDailyAlert(client, SCOPE, { ...deps(send), now: TUESDAY }), { status: 'already_sent' });
  assert.equal(sent.length, 0);
  assert.equal(tables.daily_alerts.length, 1);
});

test('the facts: contacts that got an email, research and opportunities by role', async () => {
  const data = seed();
  data.enriched_leads.push(
    { id: 'l1', organization_id: ORG, user_id: 'u-ana', email: 'nuevo@x.cl', full_name: 'Pedro Rojas', created_at: '2026-10-19T18:00:00Z' },
    { id: 'l2', organization_id: ORG, user_id: 'u-ana', email: 'r-old@empresa.cl', full_name: 'Ya escrito', created_at: '2026-10-19T18:00:00Z' },
    { id: 'l3', organization_id: ORG, user_id: 'u-ana', email: 'antiguo@x.cl', full_name: 'Viejo', created_at: '2026-10-01T18:00:00Z' },
  );
  data.lead_research_jobs.push({ organization_id: ORG, user_id: 'u-ana', lead_id: 'l1', company_name: 'Retail Sur', email: 'nuevo@x.cl', status: 'completed', completed_at: '2026-10-20T02:00:00Z' },
    { organization_id: ORG, user_id: 'u-ana', lead_id: 'l9', company_name: 'Minera Norte', email: null, status: 'failed', completed_at: '2026-10-20T02:00:00Z' });
  const opportunity = (id: string, at: string, evaluation: string) => ({ id, organization_id: ORG, kind: 'tender', title: `Licitación ${id}`, deadline_at: at, data: { evaluation } });
  data.commercial_opportunities.push(opportunity('o-mine', '2026-10-22T18:00:00Z', 'review'), opportunity('o-free', '2026-10-23T18:00:00Z', 'recommended'),
    opportunity('o-out', '2026-10-22T18:00:00Z', 'excluded'), opportunity('o-late', '2026-10-30T18:00:00Z', 'recommended'), opportunity('o-won', '2026-10-22T18:00:00Z', 'recommended'));
  data.opportunity_work.push({ organization_id: ORG, opportunity_id: 'o-mine', state: 'in_progress', responsible_id: 'u-ana' },
    { organization_id: ORG, opportunity_id: 'o-won', state: 'won', responsible_id: 'u-ana' });
  const { client } = memory(data);
  const since = '2026-10-19T11:30:00.000Z';
  const facts = await readAlertFacts(client, SCOPE, { now: TUESDAY, since, opportunities: 'manager' });
  assert.equal(facts.name, 'Ana');
  assert.deepEqual(facts.newReady, { count: 1, yesterday: true });
  assert.equal(facts.ready, 2);
  assert.deepEqual(facts.research, [{ leadId: 'l1', name: 'Pedro Rojas' }]);
  assert.deepEqual(facts.closing.map(item => [item.id, item.mine, item.recommended]), [['o-mine', true, false], ['o-free', false, true]]);
  const member = await readAlertFacts(client, SCOPE, { now: TUESDAY, since, opportunities: 'mine' });
  assert.deepEqual(member.closing.map(item => item.id), ['o-mine']);
  const none = await readAlertFacts(client, SCOPE, { now: TUESDAY, since, opportunities: 'none' });
  assert.deepEqual(none.closing, []);
  assert.equal(none.goal?.source, 'default');
});

test('the facts on Oportunidades: what was assigned and the reports since the last alert, and what waits for an administrator', async () => {
  const data: any = seed();
  const at = (id: string, title: string) => ({ id, organization_id: ORG, kind: 'tender', title, deadline_at: '2026-11-30T18:00:00Z', data: { evaluation: 'review' } });
  data.commercial_opportunities.push(at('o-1', 'Aseo Hospital Regional'), at('o-2', 'Guardias Puerto Montt'), at('o-3', 'Casino Minera'), at('o-4', 'Ya cerrada'));
  data.opportunity_work.push({ organization_id: ORG, opportunity_id: 'o-2', state: 'blocked', responsible_id: 'u-diego', updated_at: '2026-10-15T12:00:00Z' },
    { organization_id: ORG, opportunity_id: 'o-4', state: 'lost', responsible_id: 'u-diego', updated_at: '2026-10-15T12:00:00Z' });
  data.profiles.push({ id: 'u-diego', full_name: 'Diego Fuentes', email: 'diego@axis.cl', signatures: {} });
  data.opportunity_notifications = [
    { organization_id: ORG, user_id: 'u-ana', opportunity_id: 'o-1', kind: 'assignment', title: 'Oportunidad asignada: Aseo Hospital Regional', created_at: '2026-10-19T20:00:00Z' },
    { organization_id: ORG, user_id: 'u-ana', opportunity_id: 'o-1', kind: 'assignment', title: 'Oportunidad asignada: Aseo Hospital Regional', created_at: '2026-10-19T21:00:00Z' },
    { organization_id: ORG, user_id: 'u-ana', opportunity_id: 'o-3', kind: 'report', title: 'Informe listo: Casino Minera', created_at: '2026-10-20T01:00:00Z' },
    // A draft of the offer someone asked for and awaits: not news for the morning.
    { organization_id: ORG, user_id: 'u-ana', opportunity_id: 'o-1', kind: 'report', title: 'Borrador de oferta listo: Aseo Hospital Regional', created_at: '2026-10-20T02:00:00Z' },
    { organization_id: ORG, user_id: 'u-ana', opportunity_id: 'o-3', kind: 'assignment', title: 'Oportunidad asignada: Casino Minera', created_at: '2026-10-10T01:00:00Z' },
    { organization_id: ORG, user_id: 'u-other', opportunity_id: 'o-2', kind: 'assignment', title: 'Oportunidad asignada: Guardias Puerto Montt', created_at: '2026-10-19T20:00:00Z' },
  ];
  const decision = (id: string, opportunity: string, type: string, created: string, extra = {}) => ({ id, organization_id: ORG, opportunity_id: opportunity, kind: 'decision', actor_id: 'u-diego',
    body: 'Pide una decisión: ¿módulo opcional?', created_at: created, data: { type, dueAt: null, ...extra } });
  data.opportunity_activity = [
    decision('d-1', 'o-1', 'ask', '2026-10-17T12:00:00Z'),
    // Answered: no longer waits.
    decision('d-2', 'o-3', 'ask', '2026-10-16T12:00:00Z'), { ...decision('d-3', 'o-3', 'reply', '2026-10-18T12:00:00Z'), actor_id: 'u-ana' },
    // On a closed one: no longer waits for anyone.
    decision('d-4', 'o-4', 'no_go', '2026-10-14T12:00:00Z'),
  ];
  const { client } = memory(data);
  const since = '2026-10-19T11:30:00.000Z';
  const manager = await readAlertFacts(client, SCOPE, { now: TUESDAY, since, opportunities: 'manager' });
  assert.deepEqual(manager.assigned, [{ id: 'o-1', title: 'Aseo Hospital Regional' }], 'once each, only since the last alert, only the person\'s own');
  assert.deepEqual(manager.reports, [{ id: 'o-3', title: 'Casino Minera' }]);
  assert.deepEqual(manager.waiting?.map(item => [item.id, item.kind, item.who]), [['o-2', 'blocked', 'Alguien del equipo'], ['o-1', 'ask', 'Diego']], 'the oldest first');
  const member = await readAlertFacts(client, SCOPE, { now: TUESDAY, since, opportunities: 'mine' });
  assert.equal(member.waiting, undefined, 'what waits for an administrator is theirs');
  assert.deepEqual(member.assigned?.map(item => item.id), ['o-1']);
});

test('whoever only works Oportunidades gets no prospecting goal; whoever prospects, or has no Oportunidades, keeps it', async () => {
  const data: any = { ...seed(), contacted_leads: [], leads: [] };
  const since = '2026-10-19T11:30:00.000Z';
  const tenders = await readAlertFacts(memory(data).client, SCOPE, { now: TUESDAY, since, opportunities: 'mine' });
  assert.equal(tenders.goal, null, 'nobody saved, given an email or written to');
  assert.equal((await readAlertFacts(memory(data).client, SCOPE, { now: TUESDAY, since, opportunities: 'none' })).goal?.source, 'default');
  const saver = { ...data, leads: [{ id: 'lead-1', organization_id: ORG, user_id: 'u-ana' }] };
  assert.equal((await readAlertFacts(memory(saver).client, SCOPE, { now: TUESDAY, since, opportunities: 'manager' })).goal?.source, 'default', 'a contact saved is prospecting');
  const other = { ...data, leads: [{ id: 'lead-2', organization_id: ORG, user_id: 'u-diego' }] };
  assert.equal((await readAlertFacts(memory(other).client, SCOPE, { now: TUESDAY, since, opportunities: 'mine' })).goal, null, 'someone else\'s contacts are not hers');
});

test('whoever is in charge hears a week ahead once, then in the last three days', async () => {
  const data: any = seed();
  const at = (id: string, deadline: string) => ({ id, organization_id: ORG, kind: 'tender', title: `Licitación ${id}`, deadline_at: deadline, data: { evaluation: 'review' } });
  data.commercial_opportunities.push(at('mon', '2026-10-26T18:00:00Z'), at('tue', '2026-10-27T18:00:00Z'), at('wed', '2026-10-28T18:00:00Z'), at('far', '2026-10-30T18:00:00Z'), at('soon', '2026-10-22T18:00:00Z'));
  for (const id of ['mon', 'tue', 'wed', 'far', 'soon']) data.opportunity_work.push({ organization_id: ORG, opportunity_id: id, state: 'working', responsible_id: 'u-ana' });
  const since = '2026-10-19T11:30:00.000Z';
  const ids = async (now: Date) => (await readAlertFacts(memory(data).client, SCOPE, { now, since, opportunities: 'mine' })).closing.map(item => item.id);
  // Tuesday 20: «soon» closes on Thursday; Monday 26 is six days ahead (its seventh was Monday 19, with no alert) and Tuesday 27 seven.
  assert.deepEqual(await ids(TUESDAY), ['soon', 'mon', 'tue']);
  // Wednesday 21: Tuesday 27 is six days ahead and was already said on Tuesday; Wednesday 28 is seven.
  assert.deepEqual(await ids(WEDNESDAY), ['soon', 'wed']);
});

test('whoever manages Oportunidades hears of a document on its day and of what is new in the searches they follow', async () => {
  // Saved searches name people by their user id, as production does.
  const ANA = '00000000-0000-4000-8000-0000000000a1', OTHER = '00000000-0000-4000-8000-0000000000b2';
  const scope = { organizationId: ORG, userId: ANA };
  const data: any = seed();
  data.opportunity_company_documents = [
    { organization_id: ORG, label: 'Certificado F30', expires_at: '2026-10-27' },
    { organization_id: ORG, label: 'Certificado ISO', expires_at: '2027-03-01' },
  ];
  data.opportunity_company_context = [{ organization_id: ORG, admin_settings: { searches: [
    { id: 's-1', name: 'Seguridad', filter: 'recommended', source: 'all', query: '', categories: ['seguridad'], notify: [ANA], createdBy: ANA },
    { id: 's-2', name: 'Aseo', filter: 'recommended', source: 'all', query: '', categories: ['aseo'], notify: [OTHER], createdBy: OTHER },
  ] } }];
  data.commercial_opportunities = [
    { id: 'n-1', organization_id: ORG, kind: 'tender', title: 'Servicio de guardias para bodegas', created_at: '2026-10-19T14:00:00Z', deadline_at: '2026-11-10T15:00:00Z', evaluation: null },
    { id: 'n-2', organization_id: ORG, kind: 'tender', title: 'Vigilancia de recintos', created_at: '2026-10-19T15:00:00Z', deadline_at: '2026-11-12T15:00:00Z', evaluation: 'excluded' },
    { id: 'n-3', organization_id: ORG, kind: 'tender', title: 'Guardias para el hospital', created_at: '2026-10-16T15:00:00Z', deadline_at: '2026-11-12T15:00:00Z', evaluation: null },
  ];
  const { client } = memory(data);
  const facts = await readAlertFacts(client, scope, { now: TUESDAY, since: '2026-10-19T11:30:00.000Z', opportunities: 'manager' });
  assert.deepEqual(facts.documents, [{ label: 'Certificado F30', daysLeft: 7 }], 'a week before; the ISO certificate is far');
  assert.deepEqual(facts.searches, [{ name: 'Seguridad', count: 1, href: '/opportunities?vista=lista&rubro=seguridad' }], 'only what arrived since the last alert and the AI did not leave out, of the search Ana follows');
  const member = await readAlertFacts(client, scope, { now: TUESDAY, since: '2026-10-19T11:30:00.000Z', opportunities: 'mine' });
  assert.equal(member.documents, undefined);
  assert.equal(member.searches, undefined);
});

test('the best new ones: recommended since the last alert, open and nobody\'s, the highest score first (audit O1)', async () => {
  const data: any = seed();
  const op = (id: string, score: number, extra: Record<string, unknown> = {}) => ({ id, organization_id: ORG, kind: 'tender', title: `Licitación ${id}`, buyer_name: 'Servicio de Salud Sur',
    deadline_at: '2026-11-05T18:00:00Z', score, data: { evaluation: 'recommended' }, ...extra });
  data.commercial_opportunities.push(op('o-a', 80), op('o-b', 95), op('o-taken', 99), op('o-closed', 90, { deadline_at: '2026-10-19T18:00:00Z' }),
    op('o-old', 97), op('o-now-review', 98, { data: { evaluation: 'review' } }), ...['c', 'd', 'e', 'f'].map((id, i) => op(`o-${id}`, 70 - i)));
  data.opportunity_work.push({ organization_id: ORG, opportunity_id: 'o-taken', state: 'assigned', responsible_id: 'u-diego' });
  const evaluation = (id: string, at: string) => ({ organization_id: ORG, opportunity_id: id, verdict: 'recommended', created_at: at });
  data.opportunity_evaluations = ['o-a', 'o-b', 'o-taken', 'o-closed', 'o-now-review', 'o-c', 'o-d', 'o-e', 'o-f'].map(id => evaluation(id, '2026-10-19T20:00:00Z'))
    .concat(evaluation('o-old', '2026-10-15T20:00:00Z'));
  const { client } = memory(data);
  const since = '2026-10-19T11:30:00.000Z';
  const facts = await readAlertFacts(client, SCOPE, { now: TUESDAY, since, opportunities: 'manager' });
  assert.deepEqual(facts.best?.map(item => item.id), ['o-b', 'o-a', 'o-c']);
  assert.equal(facts.best?.[0].buyer, 'Servicio de Salud Sur');
  // Only whoever manages Oportunidades hears of them.
  const member = await readAlertFacts(client, SCOPE, { now: TUESDAY, since, opportunities: 'mine' });
  assert.equal(member.best, undefined);
});

test('the contacts with a mobile still to call reach the morning alert, the newest first (plan de uso U3)', async () => {
  const data = seed();
  const lead = (id: string, name: string, phone: string | null, at: string) => ({ id, organization_id: ORG, user_id: 'u-ana', full_name: name, email: null, primary_phone: phone, phone_numbers: [], created_at: at });
  data.enriched_leads.push(
    lead('l-old', 'Leo Soto', '+56 9 1234 5678', '2026-10-10T12:00:00Z'),
    lead('l-new', 'Ana Rojas', '+56987654321', '2026-10-19T20:00:00Z'), // saved after the window opened: new
    lead('l-done', 'Rosa Díaz', '+56911112222', '2026-10-12T12:00:00Z'), // answered already
    lead('l-again', 'Pía Mella', '+56933334444', '2026-10-11T12:00:00Z'), // did not answer: call again
    lead('l-none', 'Sin Móvil', null, '2026-10-19T21:00:00Z'),
  );
  const call = (leadId: string, outcome: string) => ({ id: `call-${leadId}`, organization_id: ORG, user_id: 'u-ana', lead_id: leadId, channel: 'call', outcome, started_at: '2026-10-15T15:00:00Z', outcome_at: '2026-10-15T15:01:00Z' });
  (data as any).contact_calls = [call('l-done', 'answered'), call('l-again', 'no_answer')];
  const { client } = memory(data, { unique: UNIQUE });
  const facts = await readAlertFacts(client, SCOPE, { now: TUESDAY, since: '2026-10-19T11:30:00.000Z', opportunities: 'none' });
  assert.deepEqual(facts.toCall, { count: 3, fresh: 1, names: ['Ana Rojas', 'Pía Mella'] });

  const { sent, send } = sender();
  assert.deepEqual(await deliverDailyAlert(client, SCOPE, { ...deps(send), now: TUESDAY }), { status: 'sent' });
  assert.equal(sent[0].subject, '3 contactos con móvil para llamar hoy');
  assert.match(sent[0].text, /- Llama a Ana Rojas, Pía Mella y 1 persona más: ya tienes sus móviles \(https:\/\/app\.antonia\.ai\/saved\/leads\/enriched\?etapa=to_call\)/);

  // Before contact_calls exists, everyone with a mobile is still to call.
  const before = memory(seed(), { missing: ['contact_calls'] });
  before.tables.enriched_leads.push(lead('l-1', 'Ana Rojas', '+56987654321', '2026-10-19T20:00:00Z'));
  assert.deepEqual((await readAlertFacts(before.client, SCOPE, { now: TUESDAY, since: '2026-10-19T11:30:00.000Z', opportunities: 'none' })).toCall, { count: 1, fresh: 1, names: ['Ana Rojas'] });
});

test('how long the person has been away: the latest of their sign-in and what they did (plan de uso U5)', async () => {
  const data: any = seed();
  data.antonia_event_ledger = [
    { id: 'e1', actor_user_id: 'u-ana', occurred_at: '2026-10-08T12:00:00Z', source_confidence: 'observed' },
    { id: 'e2', actor_user_id: 'u-other', occurred_at: '2026-10-19T12:00:00Z', source_confidence: 'observed' },
  ];
  const { client } = memory(data, { unique: UNIQUE });
  const read = (lastSignInAt?: string | null) => readAlertFacts(client, SCOPE, { now: TUESDAY, since: '2026-10-19T11:30:00.000Z', opportunities: 'none', lastSignInAt });
  assert.equal((await read()).idleDays, 11, 'what they did, 11 days and a half ago');
  assert.equal((await read('2026-10-18T09:00:00Z')).idleDays, 2, 'a later sign-in wins');
  const nothing = memory(seed(), { unique: UNIQUE });
  assert.equal((await readAlertFacts(nothing.client, SCOPE, { now: TUESDAY, since: '2026-10-19T11:30:00.000Z', opportunities: 'none' })).idleDays, undefined, 'unknown is left out');
});

test('a drop of several contacts is used from the inbox: its email and its PDF open a page that needs no session; one contact still opens in the app', async () => {
  const DROP = '11111111-1111-4111-8111-111111111111';
  const contact = (leadId: string, name: string) => ({ leadId, name, title: 'Gerente HSE', company: 'Minera Andina', domain: null, industry: 'Minería', size: null, city: null,
    hasEmail: true, hasPhone: false, why: 'Calza con tu cliente ideal.', research: [], provider: 'apollo', draft: { subject: 'Brigadas', body: 'Hola {{nombre}}' }, followUps: [] });
  // Ana opened the app last week: she gets the usual email (who has not for AWAY_DAYS gets another, in the test below).
  const drop = (items: unknown[]) => ({ ...seed(), app_usage_views: [{ event_id: 'v-1', user_id: 'u-ana', organization_id: ORG, occurred_at: '2026-10-15T14:00:00Z' }],
    lead_drops: [{ id: DROP, organization_id: ORG, user_id: 'u-ana', drop_date: '2026-10-20', status: 'ready', criteria: {}, items }] });
  const previous = process.env.INTERNAL_API_SECRET;
  process.env.INTERNAL_API_SECRET = 'a-secret-for-tests';
  try {
    const several = memory(drop([contact('6accdbfcd5f5d80001cf6901', 'Pedro Araya'), contact('6accdbfcd5f5d80001cf6902', 'Luisa Soto')]), { unique: UNIQUE });
    const { sent, send } = sender();
    assert.deepEqual(await deliverDailyAlert(several.client, SCOPE, { ...deps(send), now: TUESDAY }), { status: 'sent' });
    const links = [...String(sent[0].html).matchAll(/href="https:\/\/app\.antonia\.ai\/contactos\/([A-Za-z0-9_-]{48})(\?c=[0-9a-f]{24})?"/g)];
    assert.equal(links.length, 4, 'one button per contact, «Abrir en ANTON.IA» and the way to all of them: the same address, the contacts\' own');
    assert.deepEqual([...new Set(links.map(match => match[1]))].length, 1);
    assert.deepEqual(readDropLink(links[0][1], { now: TUESDAY }), { dropId: DROP, expiresAt: new Date(TUESDAY.getTime() + 14 * 86_400_000) });
    assert.ok(!String(sent[0].html).includes('/dashboard/contactos/') && !String(sent[0].text).includes('/dashboard/contactos/') && !String(sent[0].html).includes('enriquecer=1'));
    assert.equal(sent[0].attachments.length, 1);
    assert.equal(several.tables.lead_drops[0].status, 'sent');

    // With an address of its own for these emails (LEAD_DROPS_PUBLIC_URL), the contacts' email and its PDF are all there; the
    // rest of the day keeps the app's address.
    process.env.LEAD_DROPS_PUBLIC_URL = 'https://contactos.example.test';
    try {
      const data = drop([contact('6accdbfcd5f5d80001cf6901', 'Pedro Araya'), contact('6accdbfcd5f5d80001cf6902', 'Luisa Soto')]);
      data.contacted_leads.push(reply('r-new', '2026-10-19T22:00:00Z'));
      const branded = sender();
      assert.deepEqual(await deliverDailyAlert(memory(data, { unique: UNIQUE }).client, SCOPE, { ...deps(branded.send), now: TUESDAY }), { status: 'sent' });
      assert.equal([...String(branded.sent[0].html).matchAll(/href="https:\/\/contactos\.example\.test\/contactos\/[A-Za-z0-9_-]{48}(\?c=[0-9a-f]{24})?"/g)].length, 4);
      assert.ok(!String(branded.sent[0].html).includes('app.antonia.ai') && !String(branded.sent[0].text).includes('app.antonia.ai'));
      assert.ok(String(branded.sent[1].html).includes('https://app.antonia.ai') && !String(branded.sent[1].html).includes('contactos.example.test'));
    } finally { delete process.env.LEAD_DROPS_PUBLIC_URL; }

    // Whoever has a plan of their own in two workspaces gets an email from each: the subject says which, and its answers keep it.
    const both = drop([contact('6accdbfcd5f5d80001cf6901', 'Pedro Araya'), contact('6accdbfcd5f5d80001cf6902', 'Luisa Soto')]) as any;
    both.lead_drop_person_plans = [SCOPE.organizationId, 'org-otra'].map(organization_id => ({ organization_id, user_id: SCOPE.userId, lead_drop_size: 20, lead_drop_weekdays: [1, 2, 3, 4, 5], starts_on: null }));
    both.organizations = [{ id: SCOPE.organizationId, name: 'Andes Cursos', lead_drop_size: 1, lead_drop_weekdays: [2, 3, 5] }];
    const named = sender(), twice = memory(both, { unique: UNIQUE });
    assert.deepEqual(await deliverDailyAlert(twice.client, SCOPE, { ...deps(named.send), now: TUESDAY }), { status: 'sent' });
    assert.equal(named.sent[0].subject, '2 contactos nuevos de Andes Cursos para ti');
    assert.equal(twice.tables.lead_drops[0].criteria.subject, '2 contactos nuevos de Andes Cursos para ti');

    // Only about the contacts: its own subject and nothing of the rest of the day. The person goes on from the inbox or from the app
    // (15 Nov 2026): all of them looked up at once, with their mobiles or without, or the same contacts in «Hoy».
    assert.equal(sent.length, 1);
    assert.equal(sent[0].subject, '2 contactos nuevos para ti');
    assert.match(sent[0].text, /^Hola, Ana\. Tus contactos del día ya están listos\.\n\n\nEnriquécelos de una vez\. Te respondemos en esta misma conversación/);
    const token = links[0][1];
    assert.ok(sent[0].text.includes(`Enriquecer los 2 · 2 créditos: https://app.antonia.ai/contactos/${token}?todos=correo\nCon sus teléfonos · 16 créditos: https://app.antonia.ai/contactos/${token}?todos=telefono\nAbrir en ANTON.IA: https://app.antonia.ai/contactos/${token}\n\nPedro Araya, Gerente HSE en Minera Andina`));
    assert.match(sent[0].html, new RegExp(`<td bgcolor="#2563eb"[^>]*><a href="https://app\\.antonia\\.ai/contactos/${token}\\?todos=correo"[^>]*>Enriquecer los 2 · 2 créditos</a>`));
    assert.match(sent[0].html, new RegExp(`<a href="https://app\\.antonia\\.ai/contactos/${token}"[^>]*>Abrir en ANTON\\.IA &rsaquo;</a>`), 'straight to the contacts\' screen, not through «Hoy»');
    // It opens a conversation of its own: what the person does from it is answered there (src/lib/lead-drop-thread.ts).
    assert.equal(sent[0].headers.References, `<contactos.${DROP}@contactos.anton-ia.yago.cl>`);
    assert.equal(sent[0].headers['In-Reply-To'], sent[0].headers.References);
    assert.ok(!sent[0].text.includes('Abrir ANTON.IA:') && !sent[0].html.includes('>Abrir ANTON.IA<'), 'the alert button of the rest of the day is not here');

    // The rest of the day (a reply, an opportunity, a search that keeps failing) is a second email, without the contacts or the PDF.
    const busyDay = () => {
      const data = drop([contact('6accdbfcd5f5d80001cf6901', 'Pedro Araya'), contact('6accdbfcd5f5d80001cf6902', 'Luisa Soto')]);
      data.contacted_leads.push(reply('r-new', '2026-10-19T22:00:00Z'));
      return data;
    };
    const busy = memory(busyDay(), { unique: UNIQUE });
    const two = sender();
    assert.deepEqual(await deliverDailyAlert(busy.client, SCOPE, { ...deps(two.send), now: TUESDAY }), { status: 'sent' });
    assert.deepEqual(two.sent.map(email => email.subject), ['2 contactos nuevos para ti', 'Te respondió Persona r-new']);
    assert.ok(!two.sent[0].text.includes('Persona r-new') && two.sent[0].attachments.length === 1);
    assert.ok(two.sent[1].text.includes('Persona r-new'));
    assert.ok(!two.sent[1].text.includes('Pedro Araya') && !two.sent[1].text.includes('/contactos/') && two.sent[1].attachments === undefined);
    assert.match(two.sent[1].text, /Abrir ANTON\.IA/);
    assert.equal(busy.tables.daily_alerts.length, 1, 'one alert a day, whatever it took to send it');
    assert.deepEqual([busy.tables.daily_alerts[0].status, busy.tables.daily_alerts[0].payload.lines.map((line: any) => line.kind).includes('drop')], ['sent', true]);
    // The contacts went out and the second email did not: said as a failure, and the contacts are not offered again.
    const half = memory(busyDay(), { unique: UNIQUE });
    let count = 0;
    assert.deepEqual(await deliverDailyAlert(half.client, SCOPE, { ...deps(async () => ++count === 1 ? { ok: true as const } : { ok: false as const, error: 'resend 500' }), now: TUESDAY }), { status: 'failed' });
    assert.deepEqual([half.tables.daily_alerts[0].status, half.tables.daily_alerts[0].email_error, half.tables.lead_drops[0].status], ['failed', 'resend 500', 'sent']);

    // One contact (every team's plan until it asks for more) is opened in the app, as before, in the day's one email.
    const single = memory(drop([contact('6accdbfcd5f5d80001cf6901', 'Pedro Araya')]), { unique: UNIQUE });
    const one = sender();
    assert.deepEqual(await deliverDailyAlert(single.client, SCOPE, { ...deps(one.send), now: TUESDAY }), { status: 'sent' });
    assert.ok(String(one.sent[0].html).includes(`https://app.antonia.ai/dashboard/contactos/${DROP}`));
    const oneBusyData = drop([contact('6accdbfcd5f5d80001cf6901', 'Pedro Araya')]);
    oneBusyData.contacted_leads.push(reply('r-new', '2026-10-19T22:00:00Z'));
    const oneBusy = sender();
    await deliverDailyAlert(memory(oneBusyData, { unique: UNIQUE }).client, SCOPE, { ...deps(oneBusy.send), now: TUESDAY });
    assert.equal(oneBusy.sent.length, 1);
    assert.ok(oneBusy.sent[0].text.includes('Persona r-new') && oneBusy.sent[0].text.includes('Pedro Araya') && oneBusy.sent[0].text.includes('Abrir ANTON.IA'));
    assert.ok(!String(one.sent[0].html).includes('/contactos/AAAA') && !/\/contactos\/[A-Za-z0-9_-]{48}/.test(String(one.sent[0].html)));
  } finally { if (previous === undefined) delete process.env.INTERNAL_API_SECRET; else process.env.INTERNAL_API_SECRET = previous; }
});

test('who has not opened the app in two weeks gets their contacts written to bring them back, and the drop keeps that subject (18 nov)', async () => {
  const DROP = '22222222-2222-4222-8222-222222222222';
  const contact = (leadId: string, name: string, draft = true) => ({ leadId, name, title: 'Gerente HSE', company: 'Minera Andina', domain: null, industry: 'Minería', size: null, city: null,
    hasEmail: true, hasPhone: false, why: 'Calza con tu cliente ideal.', research: [], provider: 'apollo', ...(draft ? { draft: { subject: 'Brigadas', body: 'Hola {{nombre}}' } } : {}), followUps: [] });
  const data = (views: unknown[], items: unknown[]) => ({ ...seed(), app_usage_views: views,
    lead_drops: [{ id: DROP, organization_id: ORG, user_id: 'u-ana', drop_date: '2026-10-20', status: 'ready', criteria: { source: 'equipo' }, items }] });
  const three = [contact('6accdbfcd5f5d80001cf6901', 'Pedro Araya'), contact('6accdbfcd5f5d80001cf6902', 'Luisa Soto'), contact('6accdbfcd5f5d80001cf6903', 'Marta Pino')];
  const view = (at: string, userId = 'u-ana') => ({ event_id: `v-${at}-${userId}`, user_id: userId, organization_id: ORG, occurred_at: at });
  const previous = process.env.INTERNAL_API_SECRET;
  process.env.INTERNAL_API_SECRET = 'a-secret-for-tests';
  try {
    // Never in the app, or last there fifteen days ago (someone else's visits do not count): the email that brings them back.
    for (const views of [[], [view('2026-10-05T10:00:00Z'), view('2026-10-19T10:00:00Z', 'u-other')]]) {
      const away = memory(data(views, three), { unique: UNIQUE });
      const { sent, send } = sender();
      assert.deepEqual(await deliverDailyAlert(away.client, SCOPE, { ...deps(send), now: TUESDAY }), { status: 'sent' });
      assert.equal(sent[0].subject, 'Gerente HSE en Minera Andina y 2 contactos más, con su correo ya escrito');
      assert.match(sent[0].text, /^Hola, Ana\. Te dejamos 3 contactos con el correo ya escrito\.\n\nLos buscamos según lo que vende tu equipo\. No tienes que buscar nada: revisa el correo de cada uno y aprueba su campaña en un par de minutos\.\n/);
      assert.match(sent[0].text, /¿No recuerdas tu contraseña\? Entra en https:\/\/app\.antonia\.ai\/login y elige «¿Olvidaste tu contraseña\?»\./);
      assert.match(sent[0].html, />Te dejamos 3 contactos con el correo ya escrito<\/p><p[^>]*>Los buscamos según lo que vende tu equipo\./);
      assert.match(sent[0].html, /No tienes que buscar nada: Pedro Araya de Minera Andina, Luisa Soto de Minera Andina y 1 más\./, 'what the inbox shows after the subject');
      assert.match(sent[0].html, /<a href="https:\/\/app\.antonia\.ai\/login"[^>]*>Entra aquí<\/a>/);
      assert.match(sent[0].html, />Enriquecer los 3 · 3 créditos<\/a>/, 'the same contacts and the same buttons');
      // Its conversation: the same subject in the thread, and kept in the drop for what answers it.
      assert.equal(sent[0].headers['Thread-Topic'], sent[0].subject);
      assert.deepEqual(away.tables.lead_drops[0].criteria, { source: 'equipo', subject: sent[0].subject });
      assert.equal(away.tables.lead_drops[0].status, 'sent');
    }
    // In the app thirteen days ago: the usual email, and nothing kept in the drop.
    const recent = memory(data([view('2026-10-07T12:00:00Z')], three), { unique: UNIQUE });
    const usual = sender();
    assert.deepEqual(await deliverDailyAlert(recent.client, SCOPE, { ...deps(usual.send), now: TUESDAY }), { status: 'sent' });
    assert.equal(usual.sent[0].subject, '3 contactos nuevos para ti');
    assert.ok(!usual.sent[0].text.includes('contraseña') && !usual.sent[0].html.includes('Te dejamos'));
    assert.deepEqual(recent.tables.lead_drops[0].criteria, { source: 'equipo' });
    // The ledger cannot be read: the usual email.
    const blind = memory(data([], three), { unique: UNIQUE, missing: ['app_usage_views'] });
    const safe = sender();
    assert.deepEqual(await deliverDailyAlert(blind.client, SCOPE, { ...deps(safe.send), now: TUESDAY }), { status: 'sent' });
    assert.equal(safe.sent[0].subject, '3 contactos nuevos para ti');
    // Without their emails written yet, it does not promise them.
    const bare = memory(data([], [contact('6accdbfcd5f5d80001cf6901', 'Pedro Araya', false), contact('6accdbfcd5f5d80001cf6902', 'Luisa Soto', false)]), { unique: UNIQUE });
    const plain = sender();
    assert.deepEqual(await deliverDailyAlert(bare.client, SCOPE, { ...deps(plain.send), now: TUESDAY }), { status: 'sent' });
    assert.equal(plain.sent[0].subject, 'Gerente HSE en Minera Andina y 1 contacto más, elegidos para ti');
    assert.match(plain.sent[0].text, /^Hola, Ana\. Te dejamos 2 contactos elegidos para ti\.\n\nLos buscamos según lo que vende tu equipo\. No tienes que buscar nada: ábrelos y guarda los que te sirvan\.\n/);
  } finally { if (previous === undefined) delete process.env.INTERNAL_API_SECRET; else process.env.INTERNAL_API_SECRET = previous; }
});
