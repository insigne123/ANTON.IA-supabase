import { dayInZone, shiftDay } from '@/lib/admin/chile-time';
import { isOpportunityAdmin } from '@/lib/commercial-opportunities/workspace';
import { opportunityAssignHref } from '@/lib/commercial-opportunities/workspace-url';
import { emailButton, emailCard, emailHeadline, emailNote, emailRow, emailShell } from '@/lib/email-shell';
import { dropEmailSection, dropHref, dropName, dropSubject, type DropItem } from '@/lib/lead-drops';
import { isBusinessDay } from '@/lib/send-calendar';
import type { CreditPrices } from '@/lib/credit-prices';
import { goalNextStep, goalPace, goalsOff, progressText, type GoalProgress } from '@/lib/weekly-goals';

/**
 * «Avisos» (idea 3): one email in the morning, from Tuesday to Friday, only when there is something concrete to do. It
 * names it: «Te respondió Juan Pérez», «2 licitaciones que te sirven cierran el viernes», «Los 12 contactos que guardaste
 * ayer ya tienen correo». A goal that is behind is reason enough on Wednesdays and Fridays; any other day it only rides along.
 * On Tuesdays, Wednesdays and Fridays it also brings «Contacto del día» (src/lib/lead-drops.ts): one email a day, never two.
 * Mondays belong to the weekly report. Pure: the server reads the facts (server/daily-alerts.ts).
 */

export type AlertPerson = { id: string; name: string; company: string | null };
export type AlertOpportunity = { id: string; kind: string; title: string; deadlineAt: string; recommended: boolean; mine: boolean };
export type AlertFacts = {
  name: string;
  /** Replied since the last alert and still waiting for an answer, the oldest first. */
  newReplies: AlertPerson[];
  /** Still waiting for an answer, from before the last alert. */
  olderPending: number;
  /** Open commitments due today or already overdue. */
  commitments: Array<AlertPerson & { title: string; dueAt: string }>;
  /** Contacts that got an email since the last alert and nobody wrote to yet; `yesterday` when all of them are from yesterday. */
  newReady: { count: number; yesterday: boolean };
  /** All the contacts ready to write, for the goal's next step. */
  ready: number;
  /** Research that finished since the last alert: the contact (enriched lead) and a name to say. */
  research: Array<{ leadId: string | null; name: string }>;
  /** Opportunities of the person, or recommended and nobody's when they manage them, closing within three days. */
  closing: AlertOpportunity[];
  /** What happened on Oportunidades for this person since the last alert: assigned to them, a report ready on one of theirs. */
  assigned?: Array<{ id: string; title: string }>;
  reports?: Array<{ id: string; title: string }>;
  /**
   * What waits for an administrator: decisions asked (or a proposal not to apply) with no answer yet and opportunities blocked, the oldest
   * first, with who asked and since when. Every day while they wait: it is the reminder that was missing.
   */
  waiting?: Array<{ id: string; title: string; kind: 'ask' | 'no_go' | 'blocked'; who: string; since: string; dueAt: string | null }>;
  /** The sources of the daily search that failed two days in a row or more (source-health.ts), for whoever manages Oportunidades. */
  sources?: Array<{ label: string; days: number }>;
  /** The company's documents that just reached one of the days they are told on (documentDue), for whoever manages Oportunidades. */
  documents?: Array<{ label: string; daysLeft: number }>;
  /** The new opportunities of the saved searches this person hears of (admin-settings.ts). */
  searches?: Array<{ name: string; count: number; href: string }>;
  /**
   * The best new ones (audit O1, 1 Nov 2026): what the evaluation recommended since the last alert, still open and nobody's, the highest
   * score first and at most BEST_PER_ALERT, for whoever manages Oportunidades. The daily search kept thousands a month nobody opened.
   * Each comes with «Asignar» (2 Nov 2026): who manages them gives it to someone from the email, without looking for it first.
   */
  best?: Array<{ id: string; title: string; buyer: string | null; deadlineAt: string | null }>;
  goal: GoalProgress | null;
  /** Days since the person last signed in or did something recorded (plan de uso U5); null or absent when unknown. */
  idleDays?: number | null;
  /** Today's «Contacto del día», when it is ready. */
  drop?: { id: string; items: DropItem[]; /** The page of the drop that needs no session, when it has one (server/lead-drop-link.ts). */ link?: string | null; /** What an email and a phone cost the organization (credit-prices.ts). */ prices?: CreditPrices; /** The person asks for the phone with every contact: the email offers it first (lead-drops.ts, followHabits). */ phoneFirst?: boolean } | null;
  /** Conversations of Cowork whose proposal waits for the person (COW-04): every day while they wait, as the decisions above. */
  coworkApprovals?: number;
  /**
   * Plan de uso U3 (2 Nov 2026): the person's contacts with a mobile still to call («Por llamar», src/lib/contact-calls.ts), how many
   * were saved since the last alert, and the names of the newest two. Absent when it could not be read.
   */
  toCall?: { count: number; fresh: number; names: string[] } | null;
};
export type AlertKind = 'reply' | 'pending' | 'commitment' | 'decision' | 'approval' | 'source' | 'document' | 'closing' | 'assigned' | 'best' | 'report' | 'search' | 'call' | 'drop' | 'research' | 'ready' | 'goal';
/** How many of the best new opportunities one alert names: three a manager can give out before the day starts (five read as a list). */
export const BEST_PER_ALERT = 3;
/**
 * Whether the morning alert speaks to this person as who manages Oportunidades: the decisions, the best new ones with «Asignar» and
 * what closes with nobody on it. Only an owner or an administrator can assign there, so a manager named in «Tu semana» who is neither
 * gets a member's alert (its links would open nothing), and while no named manager can assign, the owners and administrators keep it,
 * as when none is named.
 */
export function managesOpportunityAlert(userId: string, role: string, named: readonly string[], admins: ReadonlySet<string>) {
  const able = named.filter(id => admins.has(id));
  return able.length ? able.includes(userId) : isOpportunityAdmin(role);
}

/** A week without coming in: from then on, on Tuesdays, the contacts already waiting are reason enough for the alert (U5). */
export const IDLE_DAYS = 7;
/**
 * Days without opening the app after which the email of the day's contacts is written to bring the person back (18 Nov 2026, the
 * owner: «a esos claramente debemos ponerles un mensaje distinto, para incentivarlos a meterse»).
 */
export const AWAY_DAYS = 14;

/**
 * The days a document of the company is told on before it lapses: two weeks ahead (time to ask for a new F30), a week, the day before
 * and the day itself; and once after it lapsed. Never every day: an F30 lasts a month, so it is about to lapse half the time.
 */
export const DOCUMENT_ALERT_DAYS = [15, 7, 1, 0, -1];
/**
 * Whether today's alert is the first since a document crossed one of those days. `gapDays` is how many days since the last alert
 * (they go Tuesday to Friday, so a crossing on a weekend or a Monday is told on Tuesday).
 */
export const documentDue = (daysLeft: number, gapDays: number) => DOCUMENT_ALERT_DAYS.some(day => daysLeft <= day && day < daysLeft + Math.max(1, gapDays));
const documentText = (item: { label: string; daysLeft: number }) => (item.daysLeft < 0 ? `Venció ${item.label}: renuévalo antes de la próxima postulación`
  : item.daysLeft === 0 ? `${item.label} vence hoy` : item.daysLeft === 1 ? `${item.label} vence mañana` : `${item.label} vence en ${item.daysLeft} días`);
/** A line of the alert; `action` is a second, smaller step beside it («Asignar» on the best new opportunities). */
export type AlertLine = { kind: AlertKind; text: string; href: string; action?: { label: string; href: string } };
export type DailyAlert = { subject: string; lines: AlertLine[] };

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const weekdayOf = (day: string) => new Date(`${day}T12:00:00.000Z`).getUTCDay();
const plural = (count: number, one: string, many: string) => `${count.toLocaleString('es-CL')} ${count === 1 ? one : many}`;
const who = (person: AlertPerson) => `${person.name}${person.company ? ` (${person.company})` : ''}`;

/** Tuesday to Friday: Monday has the weekly report, and a weekend or a holiday has nobody to answer. */
export const alertDay = (now: Date) => { const day = dayInZone(now); return weekdayOf(day) >= 2 && isBusinessDay(day); };
/** Wednesday and Friday: the days a goal that is behind is worth an email on its own. */
const goalDay = (now: Date) => [3, 5].includes(weekdayOf(dayInZone(now)));
/** Tuesday and Thursday: the days the contacts with a mobile still to call are worth an email on their own (the other two are the goal's). */
const callDay = (now: Date) => [2, 4].includes(weekdayOf(dayInZone(now)));

/**
 * «Llama a Ana Rojas, Leo Soto y 3 personas más: ya tienes sus móviles», the newest first. A mobile on hand is the shortest way to a
 * conversation, and whoever prospects by phone had nothing in the morning that said so.
 */
export function callText(toCall: { count: number; names: string[] }) {
  const [first, second] = toCall.names;
  if (toCall.count === 1 || !second) return toCall.count === 1 ? `Llama a ${first}: ya tienes su móvil` : `Llama a ${first} y ${plural(toCall.count - 1, 'persona más', 'personas más')}: ya tienes sus móviles`;
  if (toCall.count === 2) return `Llama a ${first} y ${second}: ya tienes sus móviles`;
  return `Llama a ${first}, ${second} y ${plural(toCall.count - 2, 'persona más', 'personas más')}: ya tienes sus móviles`;
}

/** «hoy», «mañana», «el viernes», relative to today in Chile; a week or more ahead with its date («el martes 27»), or it reads as today. */
export function dayWord(at: string, now: Date) {
  const day = dayInZone(new Date(at)), today = dayInZone(now);
  if (day === today) return 'hoy';
  if (day === shiftDay(today, 1)) return 'mañana';
  return day > shiftDay(today, 6) ? `el ${WEEKDAYS[weekdayOf(day)]} ${Number(day.slice(8))}` : `el ${WEEKDAYS[weekdayOf(day)]}`;
}

const KIND_WORDS: Record<string, [string, string]> = { tender: ['licitación', 'licitaciones'], compra_agil: ['compra ágil', 'compras ágiles'] };

/** «2 licitaciones que te sirven cierran el viernes», «Una oportunidad a tu cargo cierra mañana». */
export function closingText(items: AlertOpportunity[], now: Date) {
  const kinds = new Set(items.map(item => item.kind));
  const [one, many] = kinds.size === 1 ? KIND_WORDS[items[0].kind] || ['oportunidad', 'oportunidades'] : ['oportunidad', 'oportunidades'];
  const qualifier = items.every(item => item.mine) ? ' a tu cargo' : items.every(item => item.recommended) ? ' que te sirven' : '';
  const days = [...new Set(items.map(item => dayWord(item.deadlineAt, now)))];
  const when = days.length === 1 ? days[0] : 'en los próximos días';
  if (items.length === 1) {
    const singular = qualifier === ' que te sirven' ? ' que te sirve' : qualifier;
    return `Una ${one}${singular} cierra ${when}: ${items[0].title}`;
  }
  return `${items.length.toLocaleString('es-CL')} ${many}${qualifier} cierran ${when}`;
}

/** «Aseo Hospital Regional · Servicio de Salud Sur · cierra el viernes»: one of the best new ones. */
export function bestText(item: NonNullable<AlertFacts['best']>[number], now: Date) {
  const title = item.title.replace(/\s+/g, ' ').trim().slice(0, 140);
  const buyer = item.buyer ? ` · ${item.buyer.replace(/\s+/g, ' ').trim().slice(0, 80)}` : '';
  const due = item.deadlineAt && Number.isFinite(Date.parse(item.deadlineAt)) ? ` · cierra ${dayWord(item.deadlineAt, now)}` : '';
  return `${title}${buyer}${due}`;
}

/** «Diego pide una decisión: Aseo Hospital Regional · espera hace 3 días», «Bloqueada: …», with the date asked for when it is close. */
export function waitingText(item: NonNullable<AlertFacts['waiting']>[number], now: Date) {
  const title = item.title.replace(/\s+/g, ' ').trim().slice(0, 140);
  const head = item.kind === 'blocked' ? `Bloqueada: ${title}` : `${item.who} ${item.kind === 'no_go' ? 'propone no postular' : 'pide una decisión'}: ${title}`;
  const days = Math.floor((now.getTime() - Date.parse(item.since)) / 86_400_000);
  const due = item.dueAt && Number.isFinite(Date.parse(item.dueAt)) ? item.dueAt : null;
  const late = due && dayInZone(new Date(due)) < dayInZone(now);
  const tail = due && (late || dayInZone(new Date(due)) <= shiftDay(dayInZone(now), 1)) ? (late ? 'la fecha pedida ya pasó' : `la piden para ${dayWord(due, now)}`)
    : days >= 2 ? `espera hace ${days} días` : '';
  return tail ? `${head} · ${tail}` : head;
}

/**
 * The morning alert, or null when there is nothing concrete to do. The subject names the most urgent thing; the body lists
 * each thing once with its link, then the goal. `goalReminders: false` keeps a goal that is behind from being the reason
 * on its own (for whoever belongs to several workspaces, it is one of them).
 */
export function composeAlert(facts: AlertFacts, now: Date, options: { goalReminders?: boolean } = {}): DailyAlert | null {
  const goal = facts.goal && !goalsOff(facts.goal.targets) ? facts.goal : null;
  const goalBehind = goal ? goalPace(goal, now).behind : false;
  const lines: AlertLine[] = [];
  let subject = '';
  const lead = (text: string) => { if (!subject) subject = text; };

  const replies = facts.newReplies;
  if (replies.length) {
    lead(replies.length === 1 ? `Te respondió ${replies[0].name}` : replies.length === 2 ? `Te respondieron ${replies[0].name} y ${replies[1].name}`
      : `Te respondieron ${replies[0].name} y ${replies.length - 1} personas más`);
    for (const person of replies.slice(0, 3)) lines.push({ kind: 'reply', text: `${who(person)} te respondió`, href: `/contacted?c=${encodeURIComponent(person.id)}` });
    if (replies.length > 3) lines.push({ kind: 'reply', text: `Y ${plural(replies.length - 3, 'respuesta más', 'respuestas más')}`, href: '/contacted/replied' });
  }

  for (const item of facts.commitments.slice(0, 2)) {
    const overdue = dayInZone(new Date(item.dueAt)) < dayInZone(now);
    const text = `${overdue ? 'Vencido' : 'Hoy'}: ${item.title} con ${who(item)}`;
    lead(text);
    lines.push({ kind: 'commitment', text, href: `/contacted?c=${encodeURIComponent(item.id)}` });
  }
  if (facts.commitments.length > 2) lines.push({ kind: 'commitment', text: `Y ${plural(facts.commitments.length - 2, 'compromiso más', 'compromisos más')}`, href: '/contacted' });

  // What waits for an administrator on Oportunidades, the oldest first; the subject when nothing above was more urgent.
  const waiting = facts.waiting || [];
  for (const item of waiting.slice(0, 2)) {
    const text = waitingText(item, now);
    lead(text.split(' · ')[0]);
    lines.push({ kind: 'decision', text, href: `/opportunities?op=${encodeURIComponent(item.id)}` });
  }
  if (waiting.length > 2) lines.push({ kind: 'decision', text: `Y ${plural(waiting.length - 2, 'oportunidad más espera', 'oportunidades más esperan')} tu respuesta`, href: '/opportunities' });

  // What Cowork proposed and waits for the person's approval: outside the tab nothing said so (COW-04).
  if (facts.coworkApprovals) lines.push({ kind: 'approval', text: facts.coworkApprovals === 1 ? 'Una propuesta de Cowork espera tu aprobación' : `${facts.coworkApprovals} propuestas de Cowork esperan tu aprobación`, href: '/cowork' });

  // A source of the search that keeps failing: a radar with nothing new looked the same as a broken one.
  for (const source of (facts.sources || []).slice(0, 2)) {
    const text = `La búsqueda de ${source.label} falló ${source.days} días seguidos`;
    lead(text);
    lines.push({ kind: 'source', text, href: '/opportunities' });
  }

  // A document the tenders ask for, on the days it is worth remembering (documentDue).
  for (const document of (facts.documents || []).slice(0, 2)) {
    const text = documentText(document);
    lead(text);
    lines.push({ kind: 'document', text, href: '/opportunities' });
  }

  const assigned = facts.assigned || [];
  if (assigned.length) {
    const text = assigned.length === 1 ? `Te asignaron: ${assigned[0].title}` : `Te asignaron ${assigned.length.toLocaleString('es-CL')} oportunidades`;
    lead(text);
    lines.push({ kind: 'assigned', text, href: assigned.length === 1 ? `/opportunities?op=${encodeURIComponent(assigned[0].id)}` : '/opportunities' });
  }

  if (facts.closing.length) {
    const text = closingText(facts.closing, now);
    lead(facts.closing.length === 1 ? text.split(':')[0] : text);
    lines.push({ kind: 'closing', text, href: facts.closing.length === 1 ? `/opportunities?op=${encodeURIComponent(facts.closing[0].id)}` : '/opportunities' });
  }

  // The best new ones, each opening its file; one that already closes soon is told above, once.
  const told = new Set(facts.closing.map(item => item.id));
  const best = (facts.best || []).filter(item => !told.has(item.id)).slice(0, BEST_PER_ALERT);
  if (best.length) {
    lead(best.length === 1 ? `Nueva y recomendada: ${best[0].title.replace(/\s+/g, ' ').trim().slice(0, 140)}` : `${best.length.toLocaleString('es-CL')} oportunidades nuevas calzan con tu oferta`);
    for (const item of best) lines.push({ kind: 'best', text: bestText(item, now), href: `/opportunities?op=${encodeURIComponent(item.id)}`,
      action: { label: 'Asignar', href: opportunityAssignHref(item.id) } });
  }

  // What is new in the searches the person keeps, each one opening the list with its filters.
  for (const search of (facts.searches || []).slice(0, 3)) {
    const text = `${search.count === 1 ? '1 nueva' : `${search.count.toLocaleString('es-CL')} nuevas`} en tu búsqueda «${search.name}»`;
    lead(text);
    lines.push({ kind: 'search', text, href: search.href });
  }

  const reports = facts.reports || [];
  if (reports.length) {
    const text = reports.length === 1 ? `Listo el informe de ${reports[0].title}` : `Listos ${reports.length.toLocaleString('es-CL')} informes de tus oportunidades`;
    lead(text);
    lines.push({ kind: 'report', text, href: reports.length === 1 ? `/opportunities?op=${encodeURIComponent(reports[0].id)}` : '/opportunities' });
  }

  // The contacts with a mobile still to call: a reason on their own when some are new since the last alert, and on Tuesdays and
  // Thursdays; any other day they ride along with the rest (below), so a list that waits does not write every morning.
  const toCall = facts.toCall?.count ? facts.toCall : null;
  const callLine: AlertLine | null = toCall ? { kind: 'call', text: callText(toCall), href: '/saved/leads/enriched?etapa=to_call' } : null;
  const callReason = Boolean(toCall && (toCall.fresh > 0 || callDay(now)));
  if (callLine && callReason) {
    lead(toCall!.count === 1 ? `Llama hoy a ${toCall!.names[0]}` : `${toCall!.count.toLocaleString('es-CL')} contactos con móvil para llamar hoy`);
    lines.push(callLine);
  }

  if (facts.drop?.items.length) {
    const count = facts.drop.items.length;
    lead(dropSubject(facts.drop.items));
    lines.push({ kind: 'drop', text: count === 1 ? 'Tu contacto de hoy, con su correo listo: guárdalo sin gastar créditos'
      : `${count} contactos nuevos para ti, con su correo listo: guárdalos sin gastar créditos`, href: dropHref(facts.drop.id) });
  }

  if (facts.research.length) {
    const [first] = facts.research;
    const text = facts.research.length === 1 ? `Lista la investigación de ${first.name}` : `Listas ${facts.research.length} investigaciones: ${facts.research.slice(0, 3).map(item => item.name).join(', ')}${facts.research.length > 3 ? '…' : ''}`;
    lead(text);
    lines.push({ kind: 'research', text, href: facts.research.length === 1 && first.leadId ? `/saved/leads/enriched?investigar=${encodeURIComponent(first.leadId)}` : '/saved/leads/enriched' });
  }

  if (facts.newReady.count) {
    // «Los que guardaste», not «tus contactos»: on a day with a «Contacto del día» the email would otherwise count two sets
    // of contacts in the same words, and whoever reads «Tus 3 contactos» next to «Tu contacto de hoy» looks for three.
    const { count, yesterday } = facts.newReady;
    const saved = `que guardaste${yesterday ? ' ayer' : ''}`;
    const text = count === 1 ? `El contacto ${saved} ya tiene correo` : `Los ${count.toLocaleString('es-CL')} contactos ${saved} ya tienen correo`;
    lead(text);
    lines.push({ kind: 'ready', text: `${text}: escríbe${count === 1 ? 'le' : 'les'} desde «Por escribir»`, href: '/saved/leads/enriched' });
  }

  // Plan de uso U5: whoever has not come in for a week hears on Tuesdays of the contacts already waiting for them, by name of what
  // to do, before a goal that is behind (which alone told them «Vas 0 de 10» and nothing they could do in a minute).
  const idle = (facts.idleDays ?? 0) >= IDLE_DAYS && weekdayOf(dayInZone(now)) === 2;
  if (idle && facts.ready > 0 && !lines.some(line => line.kind === 'ready')) {
    const text = facts.ready === 1 ? 'Te espera un contacto con correo, listo para escribirle' : `Te esperan ${facts.ready.toLocaleString('es-CL')} contactos con correo, listos para escribirles`;
    lead(text);
    lines.push({ kind: 'ready', text, href: '/saved/leads/enriched' });
  }

  const remindGoal = Boolean(options.goalReminders !== false && goal && goalBehind && goalDay(now));
  if (!lines.length && !remindGoal) return null;
  if (callLine && !callReason) lines.push(callLine);

  if (facts.olderPending && lines.length) lines.push({ kind: 'pending', text: `${facts.olderPending === 1 ? 'Te espera 1 respuesta' : `Te esperan ${facts.olderPending.toLocaleString('es-CL')} respuestas`} de días anteriores`, href: '/contacted/replied' });

  if (goal) {
    const step = goalNextStep(goal, facts.ready, facts.toCall?.count || 0);
    if (remindGoal) lead(`Vas ${goal.counts.contacted.toLocaleString('es-CL')} de ${goal.targets.contacted.toLocaleString('es-CL')} en tu meta de la semana`);
    lines.push({ kind: 'goal', text: `Meta de la semana: ${progressText(goal)}${step ? `. ${step.text}` : ''}`, href: step?.href || '/dashboard' });
  }
  return { subject, lines };
}

// ─── The email: the same lines, each a link back to the app ────────────────────────────────────────────────────────

const escape = (text: string) => text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));

/**
 * The email: each line is a link back to the app. With today's drop (the PDF is attached by the server) it has its own block
 * and button after the lines, so its line in the list is left out (it would say it twice) and «Abrir ANTON.IA» becomes a
 * quiet link: one main button per email.
 */
export function alertEmail(alert: DailyAlert, name: string, appUrl: string, drop?: AlertFacts['drop'], options: { /** The person has not opened the app in a while: the contacts' email says the work is done and how to come back. */ away?: boolean } = {}) {
  const base = appUrl.replace(/\/$/, '');
  const link = (href: string) => `${base}${href}`;
  const settings = link('/dashboard?vista=semana');
  const greeting = name ? `Hola, ${name}` : 'Hola';
  const lines = drop?.items.length ? alert.lines.filter(line => line.kind !== 'drop') : alert.lines;
  const section = drop?.items.length ? dropEmailSection(drop.items, drop.id, base, { heading: lines.length > 0, link: drop.link, prices: drop.prices, phoneFirst: drop.phoneFirst }) : null;
  const alone = Boolean(section && !lines.length);
  // Someone who has not come in for a while (AWAY_DAYS), with several contacts alone in their email: what was done for them, how
  // little is left, and the way back in for whoever lost their password. The contacts and their buttons are the same.
  const away = Boolean(options.away && alone && drop!.items.length > 1);
  const written = Boolean(drop?.items.some(item => item.draft));
  const intro = away ? (written ? `Te dejamos ${drop!.items.length} contactos con el correo ya escrito` : `Te dejamos ${drop!.items.length} contactos elegidos para ti`)
    : lines.length || !section ? 'Esto te espera hoy en ANTON.IA' : drop!.items.length === 1 ? 'Tu contacto del día ya está listo' : 'Tus contactos del día ya están listos';
  const pitch = away ? `Los buscamos según lo que vende tu equipo. No tienes que buscar nada: ${written ? 'revisa el correo de cada uno y aprueba su campaña en un par de minutos' : 'ábrelos y guarda los que te sirvan'}.` : null;
  const recover = away ? link('/login') : null;
  // Contacts used from the inbox, alone in their email (dropAlertEmail): nothing sends the person into the app.
  const inbox = Boolean(section && drop?.link && !lines.length);
  const text = [
    `${greeting}. ${intro}${lines.length ? ':' : '.'}`, '',
    ...(pitch ? [pitch, ''] : []),
    ...lines.map(line => `- ${line.text} (${link(line.href)})${line.action ? `. ${line.action.label}: ${link(line.action.href)}` : ''}`), ...(lines.length ? [''] : []),
    ...(section ? [section.text, ''] : []),
    ...(inbox ? [] : [`Abrir ANTON.IA: ${link('/dashboard')}`]),
    ...(recover ? [`¿No recuerdas tu contraseña? Entra en ${recover} y elige «¿Olvidaste tu contraseña?».`] : []),
    `Te avisamos solo cuando hay algo que hacer. Los apagas en «Tu semana»: ${settings}`,
  ].join('\n');
  // A line's own step («Asignar») is a small outlined button under it: the dark «Abrir ANTON.IA» stays the one main button.
  const rows = lines.map((line, index) => `<p style="margin:0;padding:12px 0;${index ? 'border-top:1px solid #e5e7eb;' : ''}font-size:15px;line-height:22px">`
    + `<a href="${escape(link(line.href))}" style="color:#111827;text-decoration:none">${escape(line.text)}<span style="color:#2563eb"> &rsaquo;</span></a>`
    + (line.action ? `<br><a href="${escape(link(line.action.href))}" style="display:inline-block;margin-top:8px;padding:4px 12px;border:1px solid #d1d5db;border-radius:8px;color:#111827;text-decoration:none;font-size:13px;line-height:20px">${escape(line.action.label)}</a>` : '')
    + '</p>').join('');
  const open = inbox ? '' : section
    ? emailRow(`<a href="${escape(link('/dashboard'))}" style="font-size:14px;line-height:20px;font-weight:600;color:#1d4ed8;text-decoration:none">Abrir ANTON.IA &rsaquo;</a>`, { padding: '10px 4px 4px' })
    : emailRow(emailButton(link('/dashboard'), 'Abrir ANTON.IA', { color: '#111827' }), { padding: '6px 0 0' });
  // What the inbox shows after the subject: who the contacts are, or what waits today.
  const people = (drop?.items ?? []).map(item => [dropName(item), item.company].filter(Boolean).join(' de '));
  const preheader = away ? `No tienes que buscar nada: ${people.slice(0, 2).join(', ')}${people.length > 2 ? ` y ${people.length - 2} más` : ''}.`
    : alone ? `${people.slice(0, 3).join(', ')}${people.length > 3 ? ` y ${people.length - 3} más` : ''}.` : lines.map(line => line.text).join(' · ');
  // On the email's page (src/lib/email-shell.ts): the greeting and what this is, the day's lines in one card, the contacts in theirs.
  const html = emailShell(emailHeadline({ kicker: escape(greeting), title: escape(intro), lines: [pitch ? escape(pitch) : alone ? escape(section!.summary) : null] })
    + (lines.length ? emailCard(rows, { padding: '4px 18px' }) : '')
    + (section ? section.html : '')
    + open
    + emailNote(`${recover ? `¿No recuerdas tu contraseña? <a href="${escape(recover)}" style="color:#6b7280">Entra aquí</a> y elige «¿Olvidaste tu contraseña?». ` : ''}Te avisamos solo cuando hay algo que hacer. Los apagas en <a href="${escape(settings)}" style="color:#6b7280">«Tu semana»</a>.`),
    { bare: true, label: alone ? (drop!.items.length === 1 ? 'Contacto de hoy' : 'Contactos de hoy') : 'Tu día', preheader: escape(preheader) });
  return { subject: alert.subject, text, html };
}

/**
 * The email of a drop of several contacts, only about them (13 Nov 2026): its subject, each contact with its button, and nothing of
 * the rest of the day, which goes in its own email (server/daily-alerts.ts, deliverDailyAlert).
 */
export function dropAlertEmail(name: string, appUrl: string, drop: NonNullable<AlertFacts['drop']>, options: { away?: boolean; team?: string | null } = {}) {
  return alertEmail({ subject: dropSubject(drop.items, options), lines: [] }, name, appUrl, drop, options);
}
