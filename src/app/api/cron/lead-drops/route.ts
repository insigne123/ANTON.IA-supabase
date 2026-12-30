import { NextResponse } from 'next/server';
import { generateStructured } from '@/ai/openai-json';
import { dayInZone } from '@/lib/admin/chile-time';
import { DEFAULT_DROP_PLAN, dropDay, dropWorkspaces, groupByDropSize, planOfPerson } from '@/lib/lead-drops';
import { readAlertsEmail } from '@/lib/server/daily-alerts';
import { DROP_WRITE_ROUND, FINDER_GROUP_MS, dropPlans, dropsEnabled, dropsMonthlyUsd, linkRecentDrops, monthSpend, personDropPlans, personPlanKey, planOrganizationDrops, restingPeople, writeDrop } from '@/lib/server/lead-drops';
import { dropBriefEnabled, researchDropContact } from '@/lib/server/lead-drop-research';
import { canEmailEveryone, isTestAddress } from '@/lib/server/self-email';
import { getSupabaseAdminClient } from '@/lib/server/supabase-admin';
import { firebaseSchedulerResponseHeaders, isFirebaseSchedulerRequest } from '../_firebase-scheduler-auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;
/** What a run may use before it stops taking work: the scheduler's timeout is 300 s. */
const WORK_MS = 240_000;
/**
 * Since 3 Nov 2026 each contact gets a first email and three follow-ups (writeDrop), a minute or a minute and a half: four at a
 * time, and a new round only with two minutes left, so a round never outlasts the run. Six runs a morning write ~48, for ~38 drops.
 */
const PARALLEL = 4;
const ROUND_MS = 120_000;
/**
 * A team with several contacts a day (organizations.lead_drop_size, 12 Nov 2026) has drops of six or more: a round takes at most
 * this many contacts (and PARALLEL drops); a drop of more than DROP_WRITE_ROUND takes several, one after another.
 * Twelve since 18 Nov 2026 (two drops of six, or four of three): each drop now judges its contacts and may research replacements
 * before writing (lead-drop-gate.ts), so a round is longer and a run often has time for one only.
 */
const ROUND_CONTACTS = 12;
const DROP_PARALLEL = 6;

/**
 * «Contacto del día» (functions/index.ts, leadDropsTick, Monday to Friday from 2:00 to 7:40 in Chile): on the days of each
 * team's plan (Tuesdays, Wednesdays and Fridays unless its row says otherwise; a day in nobody's plan does nothing) and of
 * each person's own when they have one (lead_drop_person_plans: some of a team get more contacts than the rest), first
 * finishes the drops an earlier run planned, then plans the missing ones, organization by organization, and writes
 * them while there is time. Only for whoever will get them by email (the alerts on, an address, and their own mailbox or the
 * reports mailbox), one drop per person in their team's workspace, or one in each where they have a plan of their own. The morning alert (8:00) carries what is ready.
 * LEAD_DROPS_ENABLED=off stops it. The search is Apollo's free one (LEAD_DROPS_PROVIDER=apify goes back to Leads Finder,
 * whose spend LEAD_DROPS_MONTHLY_USD caps in the month).
 * A manual run (same secret) may name `userIds` in its body: only they are prepared, whether or not they get emails, so
 * a drop can be tried with a test account before anyone receives one. With `organizationId` too, their drop is made in
 * that workspace (only for its members), so a test account that also belongs to a customer's never writes there.
 */
export async function POST(request: Request) {
  if (!isFirebaseSchedulerRequest(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const headers = firebaseSchedulerResponseHeaders();
  const now = new Date();
  if (!dropsEnabled()) return NextResponse.json({ skipped: 'off' }, { headers });
  const body = await request.json().catch(() => null) as { userIds?: unknown; organizationId?: unknown } | null;
  const only = Array.isArray(body?.userIds) ? new Set(body!.userIds.filter((id): id is string => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)).slice(0, 20)) : null;
  const pinned = only && typeof body?.organizationId === 'string' && /^[0-9a-f-]{36}$/i.test(body.organizationId) ? body.organizationId : null;
  const started = Date.now();
  const timeLeft = () => WORK_MS - (Date.now() - started);
  const admin = getSupabaseAdminClient();
  const today = dayInZone(now);
  // Each team's days and contacts; a team without a row of its own has the default.
  const [plans, own] = await Promise.all([dropPlans(admin), personDropPlans(admin)]);
  // What a person gets in a workspace: their own plan when they have one, the team's otherwise.
  // In a team where someone has a plan of their own, whoever has none gets nothing: the team's plan is retired there (planOfPerson).
  const byPerson = new Set([...own.keys()].map(key => key.split(':')[0]));
  const planOf = (organizationId: string, userId?: string) =>
    planOfPerson(plans.get(organizationId) ?? DEFAULT_DROP_PLAN, userId ? own.get(personPlanKey(organizationId, userId)) : null, Boolean(userId) && byPerson.has(organizationId));
  const someoneToday = [...own.keys()].some(key => { const [organizationId, userId] = key.split(':'); return dropDay(now, planOf(organizationId, userId)); });
  if (!dropDay(now) && ![...plans.values()].some(plan => dropDay(now, plan)) && !someoneToday) return NextResponse.json({ skipped: 'not_drop_day' }, { headers });
  const generate = (options: Parameters<Parameters<typeof writeDrop>[2]['generate']>[0]) =>
    generateStructured({ ...options, allowDefaultModelFallback: false, maxAttempts: 1 });
  // The short research of each contact, from the web, before its emails are written (LEAD_DROPS_BRIEF=off leaves it out).
  const research = dropBriefEnabled() ? (input: Parameters<typeof researchDropContact>[0]) => researchDropContact(input, { generate, now }) : undefined;
  const result = { written: 0, planned: 0, empty: 0, failed: 0, resting: 0, spentUsd: 0 };

  const writePending = async () => {
    const pending: any = await admin.from('lead_drops').select('id,organization_id,user_id,items,criteria').eq('drop_date', today).eq('status', 'pending').limit(60);
    if (pending.error) throw new Error('pending');
    // A row without contacts is being searched from «Hoy» (pullDrop): that request completes it.
    const rows = ((pending.data || []) as any[]).filter(row => Array.isArray(row.items) && row.items.length);
    // What a drop writes in one round: a larger one goes on in the next, after the drops that were waiting (DROP_WRITE_ROUND).
    const load = (row: any) => Math.min(DROP_WRITE_ROUND, row.items.length);
    while (rows.length && timeLeft() > ROUND_MS) {
      // A round: up to PARALLEL drops and ROUND_CONTACTS contacts.
      let end = 1, contacts = load(rows[0]);
      while (end < rows.length && end < PARALLEL && contacts + load(rows[end]) <= ROUND_CONTACTS) contacts += load(rows[end++]);
      await Promise.all(rows.splice(0, end).map(async row => {
        try {
          const { left } = await writeDrop(admin, row, { generate, now, research, parallel: Math.max(3, Math.min(DROP_PARALLEL, row.items.length)) });
          if (left) rows.push(left); else result.written++;
        } catch { result.failed++; }
      }));
    }
  };

  try {
    await writePending();
    if (timeLeft() > 90_000) {
      const [members, existing, tokens]: any[] = await Promise.all([
        admin.from('organization_members').select('organization_id,user_id,created_at').order('created_at').limit(5000),
        admin.from('lead_drops').select('organization_id,user_id').eq('drop_date', today).limit(5000),
        admin.from('provider_tokens').select('user_id,provider').in('provider', ['google', 'outlook']).limit(5000),
      ]);
      if (members.error || existing.error || tokens.error) return NextResponse.json({ error: 'No pudimos leer a quién preparar.' }, { status: 503, headers });
      const done = new Map<string, Set<string>>();
      for (const row of existing.data || []) done.set(String(row.user_id), (done.get(String(row.user_id)) || new Set<string>()).add(String(row.organization_id)));
      const mailbox = new Set((tokens.data || []).map((row: any) => String(row.user_id)));
      const sender = canEmailEveryone();
      const ids = [...new Set<string>((members.data || []).map((row: any) => String(row.user_id)))]
        .filter(id => (only ? only.has(id) : sender || mailbox.has(id)));
      const reachable = new Set<string>();
      for (let start = 0; start < ids.length; start += 200) {
        const profiles: any = await admin.from('profiles').select('id,email,signatures').in('id', ids.slice(start, start + 200));
        if (profiles.error) return NextResponse.json({ error: 'No pudimos leer a quién preparar.' }, { status: 503, headers });
        for (const row of profiles.data || []) if (only || (String(row.email || '').trim() && !isTestAddress(row.email) && readAlertsEmail(row.signatures))) reachable.add(String(row.id));
      }
      // One drop per person, in the workspace of their team; one in each for whoever has a plan of their own in several (dropWorkspaces).
      const homes = dropWorkspaces((members.data || []).map((row: any) => ({ organizationId: String(row.organization_id), userId: String(row.user_id) })), {
        due: (organizationId, userId) => reachable.has(userId) && (!pinned || organizationId === pinned) && dropDay(now, planOf(organizationId, userId)),
        owned: (organizationId, userId) => own.has(personPlanKey(organizationId, userId)), done,
      });
      // Audit B3: whoever left the last six unopened rests two weeks (restingFromDrops); a run asked for by name never skips anyone.
      // A plan of one's own starts the count again: what was left unopened before it began does not rest anyone (the last one to begin).
      const since = new Map<string, string>();
      for (const [userId, workspaces] of homes) {
        const from = workspaces.map(organizationId => own.get(personPlanKey(organizationId, userId))?.startsOn || '').sort().at(-1);
        if (from) since.set(userId, from);
      }
      const resting = only ? new Set<string>() : await restingPeople(admin, [...homes.keys()], now, since);
      result.resting = resting.size;
      const byOrg = new Map<string, string[]>();
      for (const [userId, workspaces] of homes) {
        if (!resting.has(userId)) for (const organizationId of workspaces) byOrg.set(organizationId, [...(byOrg.get(organizationId) || []), userId]);
      }
      // What they looked up on their own counts before the next ones are chosen (linkFoundLeads).
      if (homes.size) await linkRecentDrops(admin, [...homes.keys()], now).catch(() => undefined);
      let spent = await monthSpend(admin, now);
      const budget = dropsMonthlyUsd();
      for (const [organizationId, people] of byOrg) {
        // Whoever gets several goes first and with the finder; the rest, as a team of one contact does.
        for (const group of groupByDropSize(people, userId => planOf(organizationId, userId).size)) {
          // A group of several contacts searches by company too (lead-drop-accounts.ts): it is not started without the time it may take.
          if (timeLeft() < (group.size > 1 ? FINDER_GROUP_MS + 10_000 : 90_000)) break;
          const plan = { size: group.size, weekdays: planOf(organizationId).weekdays };
          const planned = await planOrganizationDrops(admin, organizationId, group.people, { now, budgetUsd: budget, spentUsd: spent, plan, generate, timeLeft });
          spent += planned.spentUsd; result.spentUsd += planned.spentUsd; result.planned += planned.planned; result.empty += planned.empty;
        }
      }
      await writePending();
    }
  } catch {
    return NextResponse.json({ error: 'No pudimos preparar los contactos del día.', ...result }, { status: 503, headers });
  }
  return NextResponse.json({ ...result, spentUsd: Math.round(result.spentUsd * 10_000) / 10_000 }, { headers });
}
