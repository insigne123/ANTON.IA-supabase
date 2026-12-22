import type { SupabaseClient } from '@supabase/supabase-js';
import { dayInZone, dayStartInZone, shiftDay } from '@/lib/admin/chile-time';
import { AWAY_DAYS, BEST_PER_ALERT, alertEmail, composeAlert, documentDue, type AlertFacts, type AlertOpportunity, type AlertPerson, dropAlertEmail } from '@/lib/daily-alerts';
import { commitmentDueToday, replyNeedsAnswer } from '@/lib/home/today';
import { dropDay, dropHref, type DropItem } from '@/lib/lead-drops';
import { dropThread } from '@/lib/lead-drop-thread';
import { dropLinkBase, dropLinkUrl } from '@/lib/server/lead-drop-link';
import { preferredFullName } from '@/lib/lead-name';
import { reportWeek } from '@/lib/weekly-report';
import { dropPdf, dropPlanFor, dropTeamName } from '@/lib/server/lead-drops';
import { readWaitingOnAdmins } from '@/lib/server/commercial-opportunities/workspace-waiting';
import { groupCoworkThreads } from '@/lib/cowork/presentation';
import { readSearchHealth } from '@/lib/server/commercial-opportunities/workspace-source-health';
import { failingSources } from '@/lib/commercial-opportunities/source-health';
import { matchesSearch, readAdminSettings, searchHref, type NewOpportunity } from '@/lib/commercial-opportunities/admin-settings';
import { readPersonGoal } from '@/lib/server/weekly-goals';
import { readPeopleToCall } from '@/lib/server/contact-calls';
import type { SendSelf } from '@/lib/server/weekly-report';
import { DEFAULT_CREDIT_PRICES } from '@/lib/credit-prices';
import { loadCreditPrices } from '@/lib/server/credit-prices';

/** The reads and the delivery of «Avisos» (src/lib/daily-alerts.ts), with the service client and an explicit organization. */
type Client = SupabaseClient;
export type AlertScope = { organizationId: string; userId: string };

export class DailyAlertsError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const CLOSED_WORK = new Set(['won', 'lost', 'archived', 'submitted']);
const CLOSING_DAYS = 3;
/**
 * Whoever is in charge also hears a week ahead, once, then again in the last three days, not every day in between: seven days before,
 * or six when the seventh was a Monday (the alerts go from Tuesday to Friday).
 */
const HEADS_UP_DAYS = [6, 7];
const headsUp = (daysLeft: number, today: string) => daysLeft === 7 || (daysLeft === 6 && new Date(`${today}T12:00:00.000Z`).getUTCDay() === 2);

const READY_SCAN = 1000;

/** Whether the person gets the alerts: on unless they turned them off in «Tu semana». */
export function readAlertsEmail(signatures: unknown) {
  const settings = (signatures as any)?.daily_alerts;
  return !(settings && typeof settings === 'object' && settings.email === false);
}

/** On or off, keeping the rest of the person's signatures. */
export async function saveAlertsEmail(client: Client, userId: string, on: boolean) {
  const current: any = await client.from('profiles').select('signatures').eq('id', userId).maybeSingle();
  if (current.error) throw new DailyAlertsError('No pudimos leer tu perfil.', 503);
  const signatures = current.data?.signatures && typeof current.data.signatures === 'object' ? current.data.signatures : {};
  const saved = await client.from('profiles').update({ signatures: { ...signatures, daily_alerts: { ...(signatures.daily_alerts || {}), email: on } } }).eq('id', userId);
  if (saved.error) throw new DailyAlertsError('No pudimos guardar tu preferencia.', 503);
  return { alerts: on };
}

/** Conversations of Cowork whose latest turn waits for the person's approval, without the deleted ones, as the list counts them
 * (COW-04). Best effort: the alert goes out without the line when this cannot be read. */
async function readCoworkApprovals(client: Client, scope: AlertScope): Promise<number | undefined> {
  try {
    const [runs, settings]: any[] = await Promise.all([
      client.from('cowork_runs').select('id,message,mode,status,created_at,parent_run_id,root_run_id').eq('user_id', scope.userId)
        .eq('organization_id', scope.organizationId).order('created_at', { ascending: false }).limit(100),
      client.from('cowork_thread_settings').select('root_run_id,hidden_at').eq('user_id', scope.userId).eq('organization_id', scope.organizationId).limit(1000),
    ]);
    if (runs.error) return undefined;
    const hidden = new Set(((settings.error ? [] : settings.data || []) as any[]).filter(row => row.hidden_at).map(row => String(row.root_run_id)));
    return groupCoworkThreads((runs.data || []) as any[]).filter(thread => thread.status === 'waiting_approval' && !hidden.has(thread.rootId)).length;
  } catch {
    return undefined;
  }
}

/**
 * What the morning alert can say to one person: replies, commitments, contacts that got an email, research that finished
 * and opportunities closing, since `since`; plus the goal of the week. Opportunities only when the person may see them:
 * theirs, and the recommended ones nobody has when they manage Oportunidades.
 */
/**
 * Days since the person last signed in or did something the ledger recorded, in any workspace (plan de uso U5); null when neither is
 * known. Best effort: a failed read leaves only the sign-in.
 */
async function readIdleDays(client: Client, userId: string, now: Date, lastSignInAt?: string | null) {
  const latest: any = await client.from('antonia_event_ledger').select('occurred_at').eq('actor_user_id', userId)
    .neq('source_confidence', 'diagnostic_test').order('occurred_at', { ascending: false }).limit(1);
  const times = [Date.parse(String(lastSignInAt || '')), latest.error ? Number.NaN : Date.parse(String(latest.data?.[0]?.occurred_at || ''))].filter(Number.isFinite);
  return times.length ? Math.floor((now.getTime() - Math.max(...times)) / 86_400_000) : null;
}

export async function readAlertFacts(client: Client, scope: AlertScope, options: { now: Date; since: string; opportunities: 'none' | 'mine' | 'manager'; lastSignInAt?: string | null }): Promise<AlertFacts> {
  const { now, since } = options;
  const own = (table: string, columns: string) => client.from(table).select(columns).eq('organization_id', scope.organizationId).eq('user_id', scope.userId);
  const week = reportWeek(now, 'current');
  const [profile, replied, commitments, enriched, sent, research, goal, saved, coworkApprovals, toCall, idleDays] = await Promise.all([
    client.from('profiles').select('full_name').eq('id', scope.userId).maybeSingle(),
    own('contacted_leads', 'id,email,name,company,reply_intent,replied_at,conversation_resolved_at,conversation_outbound_at').not('replied_at', 'is', null).order('replied_at', { ascending: false }).limit(200),
    own('contacted_leads', 'id,name,company,data').not('data->commitment', 'is', null).limit(200),
    own('enriched_leads', 'email,created_at').not('email', 'is', null).neq('email', '').order('created_at', { ascending: false }).limit(READY_SCAN),
    own('contacted_leads', 'email').not('sent_at', 'is', null).limit(5000),
    own('lead_research_jobs', 'lead_id,company_name,email,completed_at').in('status', ['completed', 'partial']).gte('completed_at', since).order('completed_at').limit(20),
    readPersonGoal(client, scope, { from: week.from, to: week.to }),
    // Whether the person ever saved a contact: who only works Oportunidades gets no prospecting goal (below).
    options.opportunities === 'none' ? Promise.resolve({ data: [{}], error: null }) : own('leads', 'id').limit(1),
    readCoworkApprovals(client, scope),
    // «Por llamar» (plan de uso U3): best effort, the alert goes out without the line when it cannot be read.
    readPeopleToCall(client, scope, since).catch(() => null),
    readIdleDays(client, scope.userId, now, options.lastSignInAt).catch(() => null),
  ]);
  for (const result of [replied, commitments, enriched, sent, research] as any[]) if (result.error) throw new DailyAlertsError('No pudimos leer los pendientes.', 503);

  // Replies: one row per person, the same rule as «Por responder»; new when they arrived after the last alert.
  const waiting = new Map<string, AlertPerson & { repliedAt: string }>();
  for (const row of ((replied as any).data || []).filter(replyNeedsAnswer)) {
    const key = String(row.email || row.id).trim().toLowerCase();
    const known = waiting.get(key);
    if (known) known.name = preferredFullName(known.name, row.name) || known.name;
    else waiting.set(key, { id: String(row.id), name: String(row.name || row.email || 'Contacto').trim(), company: row.company || null, repliedAt: String(row.replied_at) });
  }
  const sinceTime = Date.parse(since);
  const people = [...waiting.values()].sort((a, b) => a.repliedAt.localeCompare(b.repliedAt));
  const newReplies = people.filter(person => Date.parse(person.repliedAt) >= sinceTime);

  // Contacts ready to write: an email nobody wrote to; new when saved after the last alert.
  const written = new Set(((sent as any).data || []).map((row: any) => String(row.email || '').trim().toLowerCase()));
  const ready = new Map<string, string>();
  for (const row of (enriched as any).data || []) {
    const email = String(row.email || '').trim().toLowerCase();
    if (email && !written.has(email) && !ready.has(email)) ready.set(email, String(row.created_at));
  }
  const fresh = [...ready.values()].filter(at => Date.parse(at) >= sinceTime);
  const yesterday = shiftDay(dayInZone(now), -1);

  // Research: the contact's name when it is still in «Por escribir», else the company or the address.
  const finished = ((research as any).data || []) as Array<{ lead_id: string | null; company_name: string | null; email: string | null }>;
  const leadIds = [...new Set(finished.map(row => String(row.lead_id || '')).filter(Boolean))];
  const names = leadIds.length ? await client.from('enriched_leads').select('id,full_name').eq('organization_id', scope.organizationId).in('id', leadIds) : { data: [], error: null };
  const nameOf = new Map<string, string>((((names as any).data || []) as any[]).map(row => [String(row.id), String(row.full_name || '').trim()]));
  const seenResearch = new Set<string>();
  const researchItems = finished.flatMap(row => {
    const key = String(row.lead_id || row.email || row.company_name || '');
    if (!key || seenResearch.has(key)) return [];
    seenResearch.add(key);
    const leadId = row.lead_id && nameOf.has(String(row.lead_id)) ? String(row.lead_id) : null;
    return [{ leadId, name: (leadId && nameOf.get(leadId)) || String(row.company_name || row.email || 'un contacto').trim() }];
  });

  return {
    name: String((profile as any).data?.full_name || '').trim().split(/\s+/)[0] || '',
    newReplies: newReplies.map(({ id, name, company }) => ({ id, name, company })),
    olderPending: people.length - newReplies.length,
    commitments: ((commitments as any).data || []).flatMap((row: any) => {
      const due = commitmentDueToday(row.data?.commitment, now);
      return due ? [{ id: String(row.id), name: String(row.name || 'Contacto').trim(), company: row.company || null, title: due.title, dueAt: due.dueAt }] : [];
    }).sort((a: { dueAt: string }, b: { dueAt: string }) => a.dueAt.localeCompare(b.dueAt)),
    newReady: { count: fresh.length, yesterday: fresh.length > 0 && fresh.every(at => dayInZone(new Date(at)) === yesterday) },
    ready: ready.size,
    research: researchItems,
    closing: options.opportunities === 'none' ? [] : await readClosing(client, scope, now, options.opportunities === 'manager'),
    ...(options.opportunities === 'none' ? {} : await readOpportunityNews(client, scope, { now, since, manager: options.opportunities === 'manager' })),
    // APP-15: «Meta de la semana: personas contactadas» went to everyone, also to whoever only works tenders. With access to Oportunidades
    // and nobody ever saved, given an email or written to, the goal is not theirs (a failed read keeps it, as before).
    ...(coworkApprovals ? { coworkApprovals } : {}),
    ...(toCall?.count ? { toCall } : {}),
    ...(idleDays !== null ? { idleDays } : {}),
    goal: options.opportunities !== 'none' && !(saved as any).error && !((saved as any).data || []).length && !ready.size && !written.size && !people.length ? null : goal,
  };
}

/**
 * What happened on Oportunidades for the person since the last alert, from their own notices (assigned to them, a report ready on one
 * of theirs) and, for whoever manages them, what waits for an answer: decisions with none yet and the opportunities blocked. A failed
 * read leaves these lines out; the rest of the alert still goes.
 */
async function readOpportunityNews(client: Client, scope: AlertScope, options: { now: Date; since: string; manager: boolean }) {
  const notices: any = await client.from('opportunity_notifications').select('opportunity_id,title,kind,created_at').eq('organization_id', scope.organizationId)
    .eq('user_id', scope.userId).in('kind', ['assignment', 'report']).gte('created_at', options.since).order('created_at').limit(50);
  // The titles are the notices' own (opportunity_assign and workspace-jobs.ts); a draft of the offer is asked for and awaited, so it
  // is not news for the morning.
  const once = (kind: string, prefix: RegExp) => {
    const seen = new Set<string>();
    return ((notices.error ? [] : notices.data || []) as any[]).filter(row => row.kind === kind && prefix.test(String(row.title || '')) && !seen.has(String(row.opportunity_id)) && seen.add(String(row.opportunity_id)))
      .map(row => ({ id: String(row.opportunity_id), title: String(row.title || 'Oportunidad').replace(prefix, '').slice(0, 140) }));
  };
  const news = { assigned: once('assignment', /^Oportunidad asignada:\s*/), reports: once('report', /^Informe (?:listo|disponible):\s*/) };
  if (!options.manager) return news;
  const [waiting, health, documents, searches, best] = await Promise.all([readWaitingOnAdmins(client, scope.organizationId, options.now).catch(() => null),
    readSearchHealth(client, scope.organizationId, options.now).catch(() => null), readDueDocuments(client, scope.organizationId, options).catch(() => []),
    readSearchNews(client, scope, options).catch(() => []), readBestNew(client, scope.organizationId, options).catch(() => [])]);
  const sources = health ? failingSources(health.sources).map(item => ({ label: item.label, days: item.failingDays })) : [];
  return { ...news, ...(waiting ? { waiting } : {}), ...(sources.length ? { sources } : {}), ...(documents.length ? { documents } : {}), ...(searches.length ? { searches } : {}),
    ...(best.length ? { best } : {}) };
}

/**
 * The best new ones (audit O1): what the evaluation recommended since the last alert (opportunity_evaluations keeps the first time a
 * verdict was given, so a re-read of the same tender is not new), still recommended, open and nobody's, the highest score first.
 */
async function readBestNew(client: Client, organizationId: string, options: { now: Date; since: string }) {
  const fresh: any = await client.from('opportunity_evaluations').select('opportunity_id').eq('organization_id', organizationId).eq('verdict', 'recommended')
    .gte('created_at', options.since).limit(200);
  if (fresh.error || !fresh.data?.length) return [];
  const ids = [...new Set<string>((fresh.data as any[]).map(row => String(row.opportunity_id)))];
  const [rows, work]: any[] = await Promise.all([
    client.from('commercial_opportunities').select('id,title,buyer_name,company_name,deadline_at,score,data').eq('organization_id', organizationId).in('id', ids),
    client.from('opportunity_work').select('opportunity_id,state,responsible_id').eq('organization_id', organizationId).in('opportunity_id', ids),
  ]);
  if (rows.error || work.error) return [];
  const taken = new Set(((work.data || []) as any[]).filter(row => CLOSED_WORK.has(String(row.state)) || (row.responsible_id && row.state !== 'unassigned'))
    .map(row => String(row.opportunity_id)));
  return ((rows.data || []) as any[])
    .filter(row => row.data?.evaluation === 'recommended' && !taken.has(String(row.id)) && (!row.deadline_at || Date.parse(row.deadline_at) > options.now.getTime()))
    .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0) || String(a.deadline_at || '9').localeCompare(String(b.deadline_at || '9')))
    .slice(0, BEST_PER_ALERT)
    .map(row => ({ id: String(row.id), title: String(row.title || 'Oportunidad').slice(0, 140), buyer: String(row.buyer_name || row.company_name || '').trim() || null,
      deadlineAt: row.deadline_at ? String(row.deadline_at) : null }));
}

const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00.000Z`) - Date.parse(`${from}T12:00:00.000Z`)) / 86_400_000);
/** The company's documents that reached one of the days they are told on since the last alert (documentDue), the nearest first. */
async function readDueDocuments(client: Client, organizationId: string, options: { now: Date; since: string }) {
  const result: any = await client.from('opportunity_company_documents').select('label,expires_at').eq('organization_id', organizationId).not('expires_at', 'is', null).limit(200);
  if (result.error) return [];
  const today = dayInZone(options.now);
  const gap = Math.max(1, dayDiff(dayInZone(new Date(options.since)), today));
  return ((result.data || []) as any[]).map(row => ({ label: String(row.label || 'Un documento'), daysLeft: dayDiff(today, String(row.expires_at).slice(0, 10)) }))
    .filter(item => documentDue(item.daysLeft, gap)).sort((a, b) => a.daysLeft - b.daysLeft);
}

/** What is new since the last alert in the saved searches this person hears of (admin-settings.ts); nothing before their migration. */
async function readSearchNews(client: Client, scope: AlertScope, options: { now: Date; since: string }) {
  const context: any = await client.from('opportunity_company_context').select('admin_settings').eq('organization_id', scope.organizationId).maybeSingle();
  if (context.error || !context.data) return [];
  const mine = readAdminSettings(context.data.admin_settings).searches.filter(search => search.notify.includes(scope.userId));
  if (!mine.length) return [];
  const fresh: any = await client.from('commercial_opportunities').select('kind,title,company_name,buyer_name,deadline_at,evaluation:data->>evaluation,summary:data->summary->>text')
    .eq('organization_id', scope.organizationId).gte('created_at', options.since).limit(1000);
  if (fresh.error) return [];
  return mine.map(search => ({ name: search.name, href: searchHref(search), count: ((fresh.data || []) as NewOpportunity[]).filter(item => matchesSearch(item, search, options.now)).length }))
    .filter(item => item.count > 0);
}

/**
 * Opportunities closing from now to the end of the third day after today (on Tuesday, until Friday night) that are the
 * person's, or recommended and nobody's when they manage them.
 */
async function readClosing(client: Client, scope: AlertScope, now: Date, manager: boolean): Promise<AlertOpportunity[]> {
  const today = dayInZone(now);
  const soon = dayStartInZone(shiftDay(today, CLOSING_DAYS + 1)).toISOString();
  const until = dayStartInZone(shiftDay(today, Math.max(CLOSING_DAYS, ...HEADS_UP_DAYS) + 1)).toISOString();
  const daysLeft = (at: string) => Math.round((dayStartInZone(dayInZone(new Date(at))).getTime() - dayStartInZone(today).getTime()) / 86_400_000);
  // What closes within three days, and the person's own opportunities, whose week-ahead heads-up the first read would cut off.
  const [closing, own]: any[] = await Promise.all([
    client.from('commercial_opportunities').select('id,kind,title,deadline_at,data').eq('organization_id', scope.organizationId)
      .gte('deadline_at', now.toISOString()).lt('deadline_at', soon).order('deadline_at').limit(100),
    client.from('opportunity_work').select('opportunity_id').eq('organization_id', scope.organizationId).eq('responsible_id', scope.userId).limit(200),
  ]);
  if (closing.error || own.error) throw new DailyAlertsError('No pudimos leer las oportunidades.', 503);
  const ownIds = ((own.data || []) as any[]).map(row => String(row.opportunity_id));
  const ahead: any = ownIds.length ? await client.from('commercial_opportunities').select('id,kind,title,deadline_at,data').eq('organization_id', scope.organizationId)
    .in('id', ownIds).gte('deadline_at', soon).lt('deadline_at', until) : { data: [], error: null };
  if (ahead.error) throw new DailyAlertsError('No pudimos leer las oportunidades.', 503);
  const rows = [...((closing.data || []) as any[]), ...((ahead.data || []) as any[]).filter(row => headsUp(daysLeft(String(row.deadline_at)), today))];
  const open = rows.filter(row => row.data?.evaluation !== 'excluded');
  if (!open.length) return [];
  const work: any = await client.from('opportunity_work').select('opportunity_id,state,responsible_id').eq('organization_id', scope.organizationId).in('opportunity_id', open.map(row => row.id));
  if (work.error) throw new DailyAlertsError('No pudimos leer las oportunidades.', 503);
  const workOf = new Map<string, { state: string; responsible: string | null }>(((work.data || []) as any[]).map(row => [String(row.opportunity_id), { state: String(row.state), responsible: row.responsible_id ? String(row.responsible_id) : null }]));
  return open.flatMap(row => {
    const state = workOf.get(String(row.id));
    if (state && CLOSED_WORK.has(state.state)) return [];
    const mine = state?.responsible === scope.userId;
    const recommended = row.data?.evaluation === 'recommended';
    const nobodys = !state || state.state === 'unassigned' || !state.responsible;
    if (!mine && !(manager && nobodys && recommended)) return [];
    return [{ id: String(row.id), kind: String(row.kind), title: String(row.title || 'Oportunidad').slice(0, 140), deadlineAt: String(row.deadline_at), recommended, mine }];
  }).sort((a, b) => a.deadlineAt.localeCompare(b.deadlineAt)).slice(0, 10);
}

/** Today's «Contacto del día» of the person, once ready; nothing before the migration or while it is being written. */
async function readTodayDrop(client: Client, scope: AlertScope, today: string): Promise<{ id: string; items: DropItem[]; criteria: Record<string, unknown> } | null> {
  const result: any = await client.from('lead_drops').select('id,items,criteria').eq('organization_id', scope.organizationId).eq('user_id', scope.userId)
    .eq('drop_date', today).eq('status', 'ready').maybeSingle();
  const items = (result.error ? [] : result.data?.items || []) as DropItem[];
  return result.data && items.length ? { id: String(result.data.id), items, criteria: (result.data.criteria && typeof result.data.criteria === 'object' ? result.data.criteria : {}) as Record<string, unknown> } : null;
}

/**
 * Whether the person has not opened the app for AWAY_DAYS, in any workspace: no screen of theirs in the usage ledger since then,
 * or none ever. Their contacts' email is then written to bring them back (alertEmail). Best effort: a failed read is «not away»,
 * and they get the usual email.
 */
async function readAway(client: Client, userId: string, now: Date) {
  try {
    const latest: any = await client.from('app_usage_views').select('occurred_at').eq('user_id', userId).order('occurred_at', { ascending: false }).limit(1);
    if (latest.error) return false;
    const seen = Date.parse(String(latest.data?.[0]?.occurred_at || ''));
    return !Number.isFinite(seen) || now.getTime() - seen >= AWAY_DAYS * 86_400_000;
  } catch { return false; }
}

/**
 * One person's alert of today, kept once per organization and day and sent once: a second run the same day finds the row
 * and does nothing. Nothing to say is kept as «quiet» and not sent. The window starts at the last alert (at most four days
 * back), so what arrived over the weekend reaches Tuesday's alert.
 */
export async function deliverDailyAlert(client: Client, scope: AlertScope, deps: {
  send: SendSelf; appUrl: string; now?: Date; opportunities: 'none' | 'mine' | 'manager'; goalReminders: boolean;
  /** The person's last sign-in (auth), to tell how long they have been away (U5). */
  lastSignInAt?: string | null;
  /**
   * A day without alerts (Monday) for a team with contacts that day: the alert goes only with them. Until they are ready nothing
   * is kept, so a later run tries again and tomorrow's alert still reads from the last one sent.
   */
  requireDrop?: boolean;
}) {
  const now = deps.now ?? new Date();
  const today = dayInZone(now);
  const last: any = await client.from('daily_alerts').select('alert_date,created_at').eq('organization_id', scope.organizationId).eq('user_id', scope.userId)
    .order('alert_date', { ascending: false }).limit(1).maybeSingle();
  if (last.error) throw new DailyAlertsError('No pudimos leer los avisos.', 503);
  if (last.data?.alert_date === today) return { status: 'already_sent' as const };
  const floor = now.getTime() - 4 * 86_400_000;
  const since = new Date(last.data ? Math.max(Date.parse(last.data.created_at), floor) : now.getTime() - 86_400_000).toISOString();
  // The team's plan says which days carry contacts (dropPlanFor): one on Tuesdays, Wednesdays and Fridays unless it says more.
  const todayDrop = dropPlanFor(client as any, scope.organizationId, scope.userId).then(plan => dropDay(now, plan) ? readTodayDrop(client, scope, today) : null);
  if (deps.requireDrop && !(await todayDrop)) return { status: 'quiet' as const };
  const [facts, drop] = await Promise.all([
    readAlertFacts(client, scope, { now, since, opportunities: deps.opportunities, lastSignInAt: deps.lastSignInAt }),
    todayDrop,
  ]);
  // What the email and the PDF say a lookup costs is the organization's (credit-prices.ts); if it cannot be read, the default.
  const prices = drop ? await loadCreditPrices(scope.organizationId, client).catch(() => DEFAULT_CREDIT_PRICES) : DEFAULT_CREDIT_PRICES;
  facts.drop = drop ? { ...drop, prices, phoneFirst: Boolean((drop.criteria.habits as { phone?: unknown } | undefined)?.phone) } : drop;
  // A goal that is behind alone is worth an email in one workspace only: whoever belongs to several gets it from one.
  const alert = composeAlert(facts, now, { goalReminders: deps.goalReminders });
  const row = { organization_id: scope.organizationId, user_id: scope.userId, alert_date: today };
  if (!alert) {
    const quiet = await client.from('daily_alerts').insert({ ...row, status: 'quiet', payload: { since, lines: [] } });
    if (quiet.error && quiet.error.code !== '23505') throw new DailyAlertsError('No pudimos guardar el aviso.', 503);
    return { status: quiet.error ? 'already_sent' as const : 'quiet' as const };
  }
  const stored: any = await client.from('daily_alerts').insert({ ...row, status: 'stored', payload: { since, ...alert } }).select('id').single();
  if (stored.error) {
    if (stored.error.code === '23505') return { status: 'already_sent' as const };
    throw new DailyAlertsError('No pudimos guardar el aviso.', 503);
  }
  const profile: any = await client.from('profiles').select('email,signatures').eq('id', scope.userId).maybeSingle();
  const to = String(profile.data?.email || '').trim();
  if (!readAlertsEmail(profile.data?.signatures) || !to) return { status: 'stored' as const };
  // One contact goes in the day's email, with its research and first emails in a PDF. Several contacts (a team's plan) are an email of
  // their own, only about them (13 Nov 2026, the owner: «que el mail sea solo de leads»): what else the day has (replies, opportunities,
  // a search that keeps failing) goes in a second email, when there is any. The row keeps the whole day, as one alert.
  const own = Boolean(drop && drop.items.length > 1);
  const rest = own ? composeAlert({ ...facts, drop: null }, now, { goalReminders: deps.goalReminders }) : null;
  // A drop of several contacts is used from the inbox: its links open a page of its own, without signing in (lead-drop-link.ts).
  // That email is all at the address its link opens (LEAD_DROPS_PUBLIC_URL), its other links too; the rest of the day keeps the app's.
  const open = drop && own ? dropLinkUrl(deps.appUrl, drop.id, { now }) : null;
  const attachments = drop ? [{ filename: `contacto-del-dia-${today}.pdf`, contentType: 'application/pdf',
    content: await dropPdf(drop.items, { name: facts.name, date: today, link: open || `${deps.appUrl.replace(/\/$/, '')}${dropHref(drop.id)}`, prices }) }] : undefined;
  const mailed = drop && open ? { ...drop, link: open, prices } : drop ? { ...drop, prices } : drop;
  // The email of several contacts opens a conversation of its own: what the person does from it is answered there (lead-drop-thread.ts).
  // Whoever has not opened the app in a while gets that email written to bring them back, with a subject of its own: the drop keeps
  // it, so what answers in that conversation carries the same (dropThreadSubject).
  const away = own ? await readAway(client, scope.userId, now) : false;
  // Contacts in more than one workspace come in one email each, the same morning: the subject says which one.
  const team = own ? await dropTeamName(client, scope) : null;
  const ownEmail = own && mailed ? dropAlertEmail(facts.name, open ? dropLinkBase(deps.appUrl) : deps.appUrl, mailed, { away, team }) : null;
  const sent = await deps.send({ userId: scope.userId, to, ...(ownEmail && drop ? { ...ownEmail, headers: dropThread({ dropId: drop.id, date: today, subject: ownEmail.subject }).headers } : alertEmail(alert, facts.name, deps.appUrl, mailed)),
    ...(attachments ? { attachments } : {}) });
  const other = sent.ok && rest ? await deps.send({ userId: scope.userId, to, ...alertEmail(rest, facts.name, deps.appUrl) }) : null;
  const failure = !sent.ok ? sent : other && !other.ok ? other : null;
  const at = new Date().toISOString();
  await client.from('daily_alerts').update(failure ? { status: 'failed', email_error: failure.error.slice(0, 300) } : { status: 'sent', emailed_at: at, email_error: null }).eq('id', stored.data.id);
  if (sent.ok && drop) await client.from('lead_drops').update({ status: 'sent', emailed_at: at, updated_at: at, ...((away || team) && ownEmail ? { criteria: { ...drop.criteria, subject: ownEmail.subject } } : {}) }).eq('id', drop.id).eq('status', 'ready');
  return { status: failure ? 'failed' as const : 'sent' as const };
}
