import { type DropCallScript, type DropPhone } from '@/lib/lead-drop-call';
import { DEFAULT_CREDIT_PRICES, creditsLabel, type CreditPrices } from '@/lib/credit-prices';
import { EMAIL_AVATAR_TINTS, emailButton, emailCallout, emailCard, emailLabel, emailNote, emailPerson, emailPill, emailRow, type EmailPillTone } from '@/lib/email-shell';
import { dayInZone, shiftDay } from '@/lib/admin/chile-time';
import { isBusinessDay, nextSendingTime, shortDay } from '@/lib/send-calendar';
import { displayLeadName } from '@/lib/lead-name';
import { knownIndustry, relatedIndustries } from '@/lib/industry-families';

export { shortDay };

/**
 * «Contacto del día» (idea del dueño, 20 oct 2026): on Tuesdays, Wednesdays and Fridays each person gets one new contact
 * that fits their customer, with why we recommend it, a brief research and a first email by Cowork's Writer. The morning
 * alert carries it: a table in its body, a PDF with the research and the draft, and a link to «Buscar prospectos» in a mode
 * that shows it as a search that already found it (dropHref). Whoever gets no email opens it in «Hoy». Pure: the server
 * prepares and saves them (server/lead-drops.ts). The code calls each day's contacts a drop.
 *
 * Until 3 Nov 2026 the contact came from Apify (Leads Finder), with its email ready, so saving it cost nothing. Since then
 * (idea del dueño: «que se use Apollo para esto, buscar un lead no nos tiene costo») it comes from Apollo's free search, with
 * a first email and three follow-ups (`followUps`): «Enriquecer y guardar» looks its email up (1 credit) and keeps it in
 * «Por escribir», so the person sees how short the way is from finding someone to writing to them. LEAD_DROPS_PROVIDER=apify
 * goes back to Leads Finder.
 */

export const DROP_SIZE = 1;
/** Tuesday, Wednesday and Friday, in Chile: days of the morning alert, which carries it (Monday is the weekly report's). */
export const DROP_WEEKDAYS = [2, 3, 5];
/**
 * What a team gets (organizations.lead_drop_size and lead_drop_weekdays, since 12 Nov 2026): how many contacts each person, and on
 * which days, 1 (Monday) to 5 (Friday). Without anything said, one contact on Tuesdays, Wednesdays and Fridays, as before.
 */
export type DropPlan = { size: number; weekdays: number[] };
export const DEFAULT_DROP_PLAN: DropPlan = { size: DROP_SIZE, weekdays: DROP_WEEKDAYS };
export const MAX_DROP_SIZE = 10;
/** What one person's own plan may ask for (22 Dec 2026): someone whose whole job is to work the contacts gets twenty a day. */
export const MAX_PERSON_DROP_SIZE = 20;
/** A team's plan as its row says it; anything out of range falls back to the default, so a bad value never stops the drops. */
export function dropPlanOf(row: { lead_drop_size?: unknown; lead_drop_weekdays?: unknown } | null | undefined): DropPlan {
  const size = Number(row?.lead_drop_size);
  const weekdays = Array.isArray(row?.lead_drop_weekdays)
    ? [...new Set(row!.lead_drop_weekdays.map(Number).filter(day => Number.isInteger(day) && day >= 1 && day <= 5))].sort((a, b) => a - b) : [];
  return {
    size: Number.isInteger(size) && size >= 1 && size <= MAX_DROP_SIZE ? size : DEFAULT_DROP_PLAN.size,
    weekdays: weekdays.length ? weekdays : DEFAULT_DROP_PLAN.weekdays,
  };
}
/**
 * A person's own plan over their team's (lead_drop_person_plans, since 15 Nov 2026): how many contacts, their days (the team's when
 * the row names none) and the day it began. A row out of range is no plan: the person keeps the team's.
 */
export type PersonDropPlan = { size: number; weekdays: number[] | null; startsOn: string | null };
export function personDropPlanOf(row: { lead_drop_size?: unknown; lead_drop_weekdays?: unknown; starts_on?: unknown } | null | undefined): PersonDropPlan | null {
  const size = Number(row?.lead_drop_size);
  if (!Number.isInteger(size) || size < 1 || size > MAX_PERSON_DROP_SIZE) return null;
  const weekdays = Array.isArray(row?.lead_drop_weekdays)
    ? [...new Set(row!.lead_drop_weekdays.map(Number).filter(day => Number.isInteger(day) && day >= 1 && day <= 5))].sort((a, b) => a - b) : [];
  const startsOn = /^\d{4}-\d{2}-\d{2}/.test(String(row?.starts_on || '')) ? String(row!.starts_on).slice(0, 10) : null;
  return { size, weekdays: weekdays.length ? weekdays : null, startsOn };
}
/**
 * The workspaces where each person gets contacts today. One, as always: of those with contacts for them, the one with most people,
 * or the first they joined; and none when they already have a drop today in any. Whoever has a plan of their own in two or more
 * gets a drop in each (22 Dec 2026, a customer whose one person works the contacts of two of their companies): there the plan was
 * given to that person on purpose, in that workspace, so one does not stand for the other.
 */
export function dropWorkspaces(members: Array<{ organizationId: string; userId: string }>, deps: {
  /** Whether that person gets contacts in that workspace today. */
  due: (organizationId: string, userId: string) => boolean;
  /** Whether the plan they get there is their own (lead_drop_person_plans). */
  owned: (organizationId: string, userId: string) => boolean;
  /** Today's drops, by person: the workspaces that have one already. */
  done: Map<string, Set<string>>;
}): Map<string, string[]> {
  const size = new Map<string, number>(), joined = new Map<string, string[]>();
  for (const { organizationId, userId } of members) {
    size.set(organizationId, (size.get(organizationId) || 0) + 1);
    if (deps.due(organizationId, userId)) joined.set(userId, [...(joined.get(userId) || []), organizationId]);
  }
  const out = new Map<string, string[]>();
  for (const [userId, workspaces] of joined) {
    const made = deps.done.get(userId) || new Set<string>();
    const own = workspaces.filter(organizationId => deps.owned(organizationId, userId));
    if (own.length > 1) {
      const left = own.filter(organizationId => !made.has(organizationId));
      if (left.length) out.set(userId, left);
    } else if (!made.size) {
      out.set(userId, [workspaces.reduce((best, next) => (size.get(next) || 0) > (size.get(best) || 0) ? next : best)]);
    }
  }
  return out;
}
/** Nothing: no contacts on any day. */
export const NO_DROP_PLAN: DropPlan = { size: 0, weekdays: [] };
/**
 * What a person gets: their own plan when they have one, on their own days or the team's; the team's otherwise.
 *
 * `byPerson`: someone of the team has a plan of their own. Then the team's plan is retired and whoever has none gets nothing
 * (18 Nov 2026, the owner, of the one contact on Tuesdays, Wednesdays and Fridays everybody else of GrupoExpro still got:
 * «quitemos ese recomendado, ese es antiguo»; of 27 sent to its active people that month, one was opened). A team where nobody
 * has a plan of their own keeps its own as before.
 */
export const planOfPerson = (team: DropPlan, own?: PersonDropPlan | null, byPerson = false): DropPlan =>
  own ? { size: own.size, weekdays: own.weekdays ?? team.weekdays } : byPerson ? NO_DROP_PLAN : team;
/**
 * People of one workspace by what they get today: one group per number of contacts, the largest first, so whoever gets several is
 * chosen with the finder and the rest as a team of one contact is.
 */
export function groupByDropSize(people: string[], sizeOf: (userId: string) => number): Array<{ size: number; people: string[] }> {
  const groups = new Map<number, string[]>();
  for (const userId of people) groups.set(sizeOf(userId), [...(groups.get(sizeOf(userId)) || []), userId]);
  return [...groups].sort((a, b) => b[0] - a[0]).map(([size, members]) => ({ size, people: members }));
}
const weekdayOf = (day: string) => new Date(`${day}T12:00:00.000Z`).getUTCDay();
/** Whether contacts come today: a day of the plan that people work on (on 8 and 25 December 2026 they went out too, to nobody at work). */
export const dropDay = (now: Date, plan: DropPlan = DEFAULT_DROP_PLAN) => plan.weekdays.includes(weekdayOf(dayInZone(now))) && isBusinessDay(dayInZone(now));
const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
/** «mañana», «el martes», «el lun 21 sep» past a week: when the next drop comes, after today's. */
export function nextDropDay(now: Date, plan: DropPlan = DEFAULT_DROP_PLAN) {
  const today = dayInZone(now);
  const ahead = Array.from({ length: 21 }, (_, index) => index + 1).find(days => plan.weekdays.includes(weekdayOf(shiftDay(today, days))) && isBusinessDay(shiftDay(today, days))) ?? 7;
  const day = shiftDay(today, ahead);
  return ahead === 1 ? 'mañana' : ahead > 7 ? `el ${shortDay(day)}` : `el ${WEEKDAYS[weekdayOf(day)]}`;
}

/** Who the contacts are for: from the person's «Perfil», a teammate's, or the contacts the team already saved. */
/** `perfil`: a person's own customer. From 27 to 29 Oct 2026 everyone got the company's; since then each person's own when they declared one,
 * and the company's otherwise, sharing a search with whoever has a similar one (groupDropPeople). */
export type DropCriteria = { titles: string[]; industries: string[]; locations: string[]; sizes: string[]; source: 'perfil' | 'equipo' | 'empresa' | 'contactos';
  /**
   * The search by company of that day (16 Nov 2026, server/lead-drop-accounts.ts): how many companies of the customer fit what the
   * team sells, how many were opened to bring their people, and the industries next to the customer's it widened to, if any.
   */
  accounts?: { fit: number; opened: number; expanded?: string[] };
  /** The subject the morning email left with, when it was not the usual one (someone away): its answers keep it (dropThreadSubject). */
  subject?: string;
  /**
   * The key the companies of this drop's search are kept under (lead_drop_accounts.customer_key): the group's customer, which is not
   * always this person's own. With it, the companies the research finds for these contacts are kept for the next search (18 Nov 2026).
   */
  accountsKey?: string;
  /**
   * The next people the finder would have offered this person, kept while the drop is pending: whoever the judge of the drop
   * (lead-drop-gate.ts) finds under the minimum is replaced with them. Removed when the drop is written.
   */
  spares?: unknown[];
  /**
   * The contacts already written of a drop too large for one round (writeDrop), kept while the rest waits in `items`. Removed when
   * the drop is written, which puts them all in `items`.
   */
  written?: unknown[];
  /**
   * How the judge of the drop went: the minimum asked, how many it judged, how many reserves came in, how many were left out, and
   * who fell short (their ids, so the team's next searches do not bring them back).
   */
  gate?: { min: number; judged: number; replaced: number; dropped: number; rejected?: string[] };
  /**
   * How the finder's run went for this customer (17 Nov 2026), in counts: the first real run of the search by company left the
   * companies' table empty and most contacts chosen by the words of their title, and nothing said why. Read by whoever reviews a
   * run; no screen shows it. `narrow`: people the searches by industry brought; `broad`: the search fell back to titles and places;
   * `hurried`: too little of the run left for the companies; `known`, `learnt`, `scored`, `fit`, `opened`: the companies read, new,
   * with a score, that fit, and opened; `saved`: whether they were kept; `candidates`, `worth`: people found and people the score
   * found worth offering; `plain`: members who got theirs by title because the score left them with nobody; `ms`: how long it took.
   */
  trace?: Record<string, number | boolean>;
  /**
   * The customer was moved to what the person looks for (followHabits, 27 Nov 2026): how many contacts they revealed from the
   * search it goes by, and whether they ask for the phone with them, which the email and the page then offer first. `levels`
   * (3 Dec 2026): how what they reveal splits between management, heads of area and staff, which a drop keeps to (pickRankedDrops).
   */
  habits?: { contacts: number; phone?: boolean; levels?: LevelShares } };
export type IcpDeclared = { roles?: string | null; industries?: string | null; locations?: string | null; size?: string | null };

/** One contact of a drop, as the person sees it before saving it: never the email or the phone, which stay in the vault. */
export type DropItem = {
  leadId: string;
  /**
   * How much the contact is worth recommending, 0 to 100, and why in one sentence (server/lead-drop-gate.ts, 18 Nov 2026): said after its
   * research, and whoever stays under the minimum is replaced before the drop is written. Absent when nobody judged it.
   */
  recommendation?: { pct: number; reason: string | null };
  name: string;
  title: string | null;
  company: string | null;
  domain: string | null;
  industry: string | null;
  size: number | null;
  city: string | null;
  hasEmail: boolean;
  hasPhone: boolean;
  /** Why it fits, from the criteria it matched. */
  why: string;
  /** Two or three short facts about the company. */
  research: string[];
  draft: { subject: string; body: string } | null;
  /** The contact in «Por escribir» once saved. */
  savedLeadId?: string | null;
  // Since 29 Oct 2026 (idea del dueño: «agrégale más info para que el usuario sepa por qué es recomendado»); drops from before have none.
  /** The level and the area of the person, in Spanish («Gerencia o jefatura», «Recursos humanos»). */
  seniority?: string | null;
  department?: string | null;
  /** Region and country, next to `city`. */
  state?: string | null;
  country?: string | null;
  /** The company's site and LinkedIn page: public, unlike the person's, which stays in the vault. */
  website?: string | null;
  companyLinkedin?: string | null;
  /** What the company does, in one sentence (writeDrop). */
  summary?: string | null;
  /** How the contact fits each part of the customer (dropFit). */
  fit?: DropFit[];
  /** Why it is worth it for what the person sells, and how to open, by a model with the data given only (writeDrop). */
  reasons?: string[];
  approach?: string | null;
  // Since 3 Nov 2026: found with Apollo's free search (see the top of this file); drops from before have neither.
  /** Found with Apollo: its email is looked up when the person saves it («Enriquecer y guardar», 1 credit). */
  provider?: 'apollo';
  /** The saved contact it became while its email was looked up: `savedLeadId` comes once it is in «Por escribir». */
  keptLeadId?: string | null;
  /** Its email lookup asked from the person's inbox (server/lead-drop-mail.ts): which try it is, when, and whether the last one found nothing. */
  lookup?: { attempt: number; at: string; missed?: boolean };
  /** Three follow-ups after the first email, by the same Writer, with the day each one goes (the first email is day 1). */
  followUps?: DropFollowUp[];
  // Since 12 Nov 2026, for teams with more than one contact a day (the finder, server/lead-drop-finder.ts).
  /** «explore»: a role next to the customer's, offered to learn whether it works; the rest are the customer's own roles. */
  track?: 'explore';
  /**
   * «Puede derivarte» (16 Nov 2026, the owner: «leads que podrían referirlos con la persona indicada, involucrados en el área que
   * buscan»): someone who works in the area but does not decide the purchase. Their email asks for the way in, it does not sell.
   */
  role?: 'refer';
  // Since 16 Nov 2026: the search by company (server/lead-drop-accounts.ts).
  /** Why this company would need what the team sells, in one sentence, as the finder scored it. */
  companyWhy?: string | null;
  /** The industry next to the customer's it came from, when the customer's own had few people left («Construcción»). */
  expanded?: string | null;
  /** What the person said of this contact, with their reason: the finder learns from it. */
  /** `wish`: what the person would like to get instead, in their words (16 Nov 2026): the finder reads the last ones of each person. */
  feedback?: { useful: boolean; reason?: string | null; wish?: string | null; at: string };
  /** The short research of the contact, read from the web before writing to it (server/lead-drop-research.ts). */
  brief?: DropBrief;
  /** When the research was tried again on opening the contact in the app (server/lead-drop-late-research.ts), found or not. */
  researchedAt?: string;
  /** The person changed the emails by hand: what goes out is theirs. */
  edited?: boolean;
  /** The campaign the person approved for this contact («Aprobar y programar», server/lead-drop-campaign.ts): its emails go out from their mailbox. */
  campaign?: { id: string; provider: 'google' | 'outlook'; approvedAt: string; /** Stopped by the person from their inbox (server/lead-drop-mail.ts). */ pausedAt?: string | null };
  /** When the campaign went to the person's inbox to read, once its email was found (server/lead-drop-campaign.ts, mailDropCampaign). */
  campaignMailedAt?: string;
  // Since 15 Nov 2026: «Para llamar» (src/lib/lead-drop-call.ts).
  /** The script of its call, prepared once when the person asks for it (server/lead-drop-call.ts). */
  call?: { script: DropCallScript; at: string };
  /** Its mobile looked up from the card after its email: which try it is and when. */
  phoneLookup?: { attempt: number; at: string };
  /** When its mobile, or the news that none came, went to the person's inbox with the script of its call (server/lead-drop-ready.ts). */
  callMailedAt?: string;
  /** Where its mobile stands, read from «Por escribir» each time the contacts are shown: never kept in the drop. */
  phone?: DropPhone;
};
/**
 * Five lines for whoever sells, each one sentence: what the company does, what is happening there now (with the date and the source
 * the search gave), why what the team sells helps it, what that role cares about and how to open. Any may be missing.
 */
export type DropBrief = {
  company: string | null;
  news: { text: string; date: string | null; source: string | null; url: string } | null;
  fit: string | null;
  role: string | null;
  opener: string | null;
};
export type DropFollowUp = { day: number; subject: string; body: string };

/**
 * The emails of a contact as a campaign sends them: the first at once, and each follow-up so many days after the one before
 * (bulk campaigns count from the previous send; the Writer names the day of each, the first being day 1). With `from`, the day the
 * campaign starts, a follow-up that would fall on a weekend or a holiday waits for the next working day, and the next one keeps its
 * distance from it; the first goes out within the sending hours (send-calendar.ts). Empty without a first email.
 */
export function dropCampaignMessages(item: Pick<DropItem, 'draft' | 'followUps'>, from?: Date): Array<{ subject: string; body: string; delayDays: number }> {
  if (!item.draft) return [];
  let previous = 1;
  let at = from ? dayInZone(nextSendingTime(from)) : null;
  return [{ subject: item.draft.subject, body: item.draft.body, delayDays: 0 }, ...(item.followUps || []).map(step => {
    let delayDays = Math.max(1, Math.round(step.day) - previous);
    previous += delayDays;
    if (at !== null) {
      while (!isBusinessDay(shiftDay(at, delayDays))) delayDays++;
      at = shiftDay(at, delayDays);
    }
    return { subject: step.subject, body: step.body, delayDays };
  })];
}
/** The day each email of a contact would go out if the campaign started on `from` (yyyy-mm-dd, in Chile): «2026-11-13», «2026-11-16»… */
export function dropSchedule(item: Pick<DropItem, 'draft' | 'followUps'>, from: Date): string[] {
  let at = dayInZone(nextSendingTime(from));
  return dropCampaignMessages(item, from).map(message => at = shiftDay(at, message.delayDays));
}
/** The name a screen, the email and the PDF show: «Daniel N.» while Apollo's search hides the surname («Daniel Ni***o»). */
export const dropName = (item: Pick<DropItem, 'name'>) => displayLeadName(item.name).text || item.name;
/** A contact whose email is still to look up: «Enriquecer y guardar» (1 credit) instead of «Guardar» (free, the email came with the search). */
export const needsLookup = (item: Pick<DropItem, 'provider' | 'savedLeadId'>) => item.provider === 'apollo' && !item.savedLeadId;
/** What saving them costs, said where they are offered: the email, the PDF, «Hoy». */
export function dropCostNote(items: Array<Pick<DropItem, 'provider'>>, prices: CreditPrices = DEFAULT_CREDIT_PRICES) {
  const one = items.length === 1;
  if (items.some(item => item.provider === 'apollo')) return one ? `Ver su correo y guardarlo usa ${creditsLabel(prices.email)}.` : `Ver el correo de cada uno y guardarlo usa ${creditsLabel(prices.email)} por contacto.`;
  return one ? 'Guardarlo no gasta créditos.' : 'Guardarlos no gasta créditos.';
}

/** How a contact fits one part of the customer: what they have, what the customer asks for, and whether it matches. */
export type DropFit = { criterion: 'Cargo' | 'Rubro' | 'Lugar' | 'Tamaño'; theirs: string; wanted: string; match: 'yes' | 'partial' | 'no' | 'unknown' };
export const FIT_LABEL: Record<DropFit['match'], string> = { yes: 'Sí', partial: 'En parte', no: 'No', unknown: 'Sin dato' };

const PROFILE_SIZES: Record<string, string> = {
  '1-10': '1,10', '11-50': '11,50', '51-200': '51,200', '201-500': '201,500', '501-1000': '501,1000', '1001-5000': '1001,5000', '5001+': '5001,1000000',
};
const list = (value: string | null | undefined, max: number) => [...new Set(String(value || '').split(/[,;\n]/).map(item => item.replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, max);
const fold = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

function fromDeclared(declared: IcpDeclared | null | undefined, source: DropCriteria['source']): DropCriteria | null {
  const titles = list(declared?.roles, 5), industries = list(declared?.industries, 5);
  if (!titles.length && !industries.length) return null;
  const size = PROFILE_SIZES[String(declared?.size || '').trim()];
  return { titles, industries, locations: list(declared?.locations, 3).length ? list(declared?.locations, 3) : ['Chile'], sizes: size ? [size] : [], source };
}

/** The most repeated titles and industries among the contacts the team saved: what they look for, said by what they keep. */
export function inferCriteria(saved: Array<{ title?: string | null; industry?: string | null }>): DropCriteria | null {
  const top = (values: Array<string | null | undefined>, max: number) => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const raw of values) {
      const label = String(raw || '').replace(/\s+/g, ' ').trim();
      if (label.length < 3 || label.length > 80) continue;
      const key = fold(label);
      const known = counts.get(key);
      if (known) known.count++; else counts.set(key, { label, count: 1 });
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'es')).slice(0, max).map(item => item.label);
  };
  const withTitle = saved.filter(row => String(row.title || '').trim());
  if (withTitle.length < 5) return null;
  return { titles: top(saved.map(row => row.title), 4), industries: top(saved.map(row => row.industry), 3), locations: ['Chile'], sizes: [], source: 'contactos' };
}

/**
 * The customer of a whole organization, for whoever did not declare one: the «Ficha de la empresa»'s; without one, the one most
 * of the team declared (the first in `team`, admins first, on a tie); else what the team saved. Null with nothing to go by.
 * On 21 Oct 2026 one search per person took 11 searches for 35 people of two companies, each with Apify's minimum charge however
 * few it brings: people with similar customers share one now (groupDropPeople).
 */
export function companyDropCriteria(company: IcpDeclared | null, team: IcpDeclared[], saved: Array<{ title?: string | null; industry?: string | null }>) {
  const fromCompany = fromDeclared(company, 'empresa');
  if (fromCompany) return fromCompany;
  const counted = new Map<string, { criteria: DropCriteria; count: number; first: number }>();
  team.forEach((declared, index) => {
    const criteria = fromDeclared(declared, 'equipo');
    if (!criteria) return;
    const key = criteriaKey(criteria);
    const known = counted.get(key);
    if (known) known.count++; else counted.set(key, { criteria, count: 1, first: index });
  });
  const top = [...counted.values()].sort((a, b) => b.count - a.count || a.first - b.first)[0];
  return top?.criteria ?? inferCriteria(saved);
}

/** A key that groups people with the same customer, so one search serves all of them. */
export const criteriaKey = (criteria: DropCriteria) => JSON.stringify([criteria.titles, criteria.industries, criteria.locations, criteria.sizes].map(values => values.map(fold).sort()));

/** A person's own customer: the one in their «Perfil» when they declared it, else the company's (companyDropCriteria). */
export function personDropCriteria(own: IcpDeclared | null | undefined, company: DropCriteria | null): DropCriteria | null {
  return fromDeclared(own, 'perfil') ?? company;
}

// What two customers are compared on: the words that say what the person does («personas», «facility»), without the level of
// the title («Gerente», «Jefe») nor linking words, in singular. To compare, the names Chile gives the area of people («RR. HH.»,
// «HR», «Personas», «Capital humano», «Talento humano», «People», «Talento») are all «recursos humanos».
const LEVELS = new Set(['gerente', 'subgerente', 'jefe', 'jefa', 'director', 'directora', 'head', 'manager', 'encargado', 'encargada',
  'coordinador', 'coordinadora', 'supervisor', 'supervisora', 'lider', 'responsable', 'analista', 'ejecutivo', 'ejecutiva', 'especialista',
  'vicepresidente', 'chief', 'officer', 'senior', 'junior', 'asistente', 'general', 'regional', 'corporativo', 'corporativa', 'area',
  'analyst', 'specialist', 'coordinator', 'assistant', 'executive', 'lead', 'leader', 'president', 'vice', 'superintendente', 'subdirector', 'subdirectora']);
// The area as Apollo and LinkedIn write it in English, said as «Perfil» says it: «Operations Manager» is of the area of «Gerente de
// Operaciones». On 3 Dec 2026 someone's only reveal in operations was an «Operations Manager», and it counted for nothing.
const AREA_WORDS: Record<string, string> = { operation: 'operacion', recruitment: 'reclutamiento', recruiting: 'reclutamiento', recruiter: 'reclutamiento',
  reclutador: 'reclutamiento', reclutadora: 'reclutamiento', selection: 'seleccion', safety: 'seguridad', security: 'seguridad', risk: 'riesgo', prevention: 'prevencion',
  sale: 'venta', logistic: 'logistica', finance: 'finanza', training: 'capacitacion', maintenance: 'mantencion', mantenimiento: 'mantencion', quality: 'calidad',
  purchasing: 'compra', procurement: 'compra', plant: 'planta', mining: 'mineria',
  // «COO» and «Chief Operating Officer» are of operations (7 Dec 2026: four of six of someone's contacts, counted as no area at all).
  coo: 'operacion', operating: 'operacion', cfo: 'finanza' };
const ENGLISH_LINKING = new Set(['and', 'the', 'for', 'with']);
const singular = (word: string) => word.length > 5 && word.endsWith('iones') ? word.slice(0, -2) : word.length > 4 && word.endsWith('s') ? word.slice(0, -1) : word;
function wordsOf(values: string[], withoutLevels: boolean, synonyms = true) {
  const words = new Set<string>();
  for (const value of values) {
    const folded = fold(value);
    const text = (synonyms ? folded.replace(/\brr\.?\s*hh\b\.?|\bhr\b|\bhuman resources\b|\bpersonas\b|\b(capital|talento) humano\b|\bpeople\b|\btalento?\b/g, ' recursos humanos ') : folded)
      .replace(/[^a-z0-9 ]/g, ' ');
    for (const raw of text.split(' ')) {
      const word = singular(raw);
      if (word.length < 3 || LINKING.has(word) || ENGLISH_LINKING.has(word) || (withoutLevels && LEVELS.has(word))) continue;
      words.add(synonyms ? AREA_WORDS[word] ?? word : word);
    }
  }
  return words;
}
/** The countries a customer looks in («Chile», «Perú»); the places as written when they name none we know. */
function placesOf(locations: string[]) {
  const countries = new Set(COUNTRIES.filter(country => locations.some(place => country.names.some(name => ` ${fold(place)} `.includes(` ${name} `)))).map(country => country.domain));
  return countries.size ? countries : new Set(locations.map(fold));
}
/** How much of `mine` is already in `theirs`, from 0 to 1; a customer without words of that kind fits anywhere. */
const covered = (mine: Set<string>, theirs: Set<string>) => mine.size ? [...mine].filter(word => theirs.has(word)).length / mine.size : 1;

/**
 * What a person looks for, said by the contacts they revealed from the search on their own (27 Nov 2026). On that day six people
 * made 94 % of a team's reveals and had saved 2 of the 280 contacts recommended to them: two of them worked Colombia and one Peru
 * while their «Perfil» said Chile, half of what three of them got were heads of operations they never look for, and all asked for
 * the phone. The «Perfil» says what someone meant to look for once; what they pay credits for says what they look for now.
 */
export type RevealedContact = { title?: string | null; industry?: string | null; country?: string | null; size?: number | null;
  /** The phone was asked for with it. */ phone?: boolean };
export type DropHabits = { contacts: number; places: string[]; titles: string[]; industries: string[]; phone: boolean;
  /** Every title and company size revealed, to weigh the declared ones against (followHabits). */ revealedTitles: string[]; sizes: number[];
  /** Every industry revealed, for the same. */ revealedIndustries: string[];
  /** How the titles revealed split between levels (levelShares); null with too few titles that name one. */ levels?: LevelShares | null };

/**
 * The level a title names: `alta` (gerencias, direcciones, heads), `media` (jefaturas, coordinaciones, supervisores) or `base`
 * (analistas, especialistas, ejecutivos, consultores). The first word of the title that names one says it: «Asistente del Gerente»
 * is an assistant. Null for a title that names none («Psychologist» does; «Public Relations» does not).
 */
export type TitleLevel = 'alta' | 'media' | 'base';
export type LevelShares = Record<TitleLevel, number>;
const levelWords = (level: TitleLevel, words: string) => words.split(' ').map(word => [word, level] as const);
const LEVEL_WORDS = new Map<string, TitleLevel>([
  ...levelWords('alta', 'gerente gerenta director directora vicepresidente vicepresidenta vp ceo cfo coo cto chro cmo presidente presidenta president socio socia dueno duena owner founder cofounder fundador fundadora'),
  ...levelWords('media', 'subgerente subgerenta subdirector subdirectora jefe jefa lead lider leader supervisor supervisora coordinador coordinadora coordinator encargado encargada responsable superintendente administrador administradora'),
  ...levelWords('base', 'analista analyst especialista specialist ejecutivo ejecutiva asistente assistant consultor consultora consultant recruiter reclutador reclutadora psicologo psicologa psychologist generalista generalist ingeniero ingeniera engineer practicante intern tecnico tecnica prevencionista asesor asesora advisor auxiliar administrativo administrativa'),
]);
// «Key Account Manager» manages an account, not people.
const STAFF_MANAGERS = new Set(['account', 'project', 'product', 'community', 'case', 'office', 'program', 'programme', 'category', 'brand']);
export function titleLevel(title: string | null | undefined): TitleLevel | null {
  const words = fold(String(title || '')).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(Boolean);
  for (let index = 0; index < words.length; index++) {
    const word = words[index], before = words[index - 1] || '', after = words[index + 1] || '';
    // «Chief of Operations» is how Apollo writes «Jefe de Operaciones»; a «Chief … Officer» is of the management.
    if (word === 'chief') return words.includes('officer') ? 'alta' : 'media';
    if (word === 'manager') return STAFF_MANAGERS.has(before) ? 'base' : 'alta';
    if (word === 'head') return after.startsWith('hunt') ? 'base' : 'alta';
    if (word === 'headhunter' || (word === 'partner' && before === 'business')) return 'base';
    const level = LEVEL_WORDS.get(word);
    if (level) return level === 'alta' && before === 'sub' ? 'media' : level;
  }
  return null;
}
/** What each level starts with before anyone's reveals are counted: ten titles do not say what a hundred do. */
const LEVEL_PRIOR = 3;
/** The share of each level among the titles that name one, from 0 to 1 (they add up to 1); null with fewer than HABITS_MIN of them. */
export function levelShares(titles: Array<string | null | undefined>): LevelShares | null {
  const counts: LevelShares = { alta: 0, media: 0, base: 0 };
  for (const title of titles) { const level = titleLevel(title); if (level) counts[level]++; }
  const total = counts.alta + counts.media + counts.base;
  if (total < HABITS_MIN) return null;
  const share = (count: number) => Math.round(((count + LEVEL_PRIOR) / (total + 3 * LEVEL_PRIOR)) * 100) / 100;
  return { alta: share(counts.alta), media: share(counts.media), base: share(counts.base) };
}
/**
 * How many of a drop of `size` each level may take for someone with those habits: its share of what they reveal, rounded up. On
 * 3 Dec 2026 someone whose 127 reveals were three in ten of management, three of heads of area and four of analysts, recruiters and
 * psychologists got five «Gerente de Personas» of six: the titles they reveal had been added to their customer, and the score still
 * put first whoever decides the purchase.
 */
export const levelCaps = (levels: LevelShares, size: number): LevelShares => ({
  alta: Math.ceil(levels.alta * size - 1e-9), media: Math.ceil(levels.media * size - 1e-9), base: Math.ceil(levels.base * size - 1e-9) });
/** How far back the reveals count, and how many it takes to say anything about a person. */
export const HABITS_DAYS = 60;
export const HABITS_MIN = 8;
/**
 * How many reveals it takes to leave out a role the person declared. On 3 Dec 2026 someone with 12 reveals, one of them in
 * operations and one in recruitment, had lost three of the five roles of their «Perfil» and got three «Gerente Corporativo» of
 * three: twelve contacts add to a customer, they do not take from it.
 */
export const HABITS_DROP_MIN = 20;
const HABIT_TITLES = 3;
const HABIT_INDUSTRIES = 4;
const HABIT_PLACES = 3;
const MAX_TITLES = 5;
const MAX_INDUSTRIES = 6;
// The countries as «Perfil» writes them; one we do not list stays as the search named it, which is how the search asks for it.
const PLACE_LABELS: Record<string, string> = { peru: 'Perú', mexico: 'México', brazil: 'Brasil', brasil: 'Brasil', spain: 'España', espana: 'España', panama: 'Panamá' };
const counted = (values: Array<string | null | undefined>, maxLength = 80) => {
  const counts = new Map<string, { label: string; count: number }>();
  for (const raw of values) {
    const label = String(raw || '').replace(/\s+/g, ' ').trim();
    if (label.length < 3 || label.length > maxLength) continue;
    const known = counts.get(fold(label));
    if (known) known.count++; else counts.set(fold(label), { label, count: 1 });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'es'));
};
/** Null with fewer than HABITS_MIN contacts: too few to move anyone's customer. */
export function dropHabits(revealed: RevealedContact[]): DropHabits | null {
  if (revealed.length < HABITS_MIN) return null;
  const countries = counted(revealed.map(row => row.country));
  const placed = countries.reduce((sum, country) => sum + country.count, 0);
  // A country holds a fifth of what the person reveals, or it is a contact that came along: 3 of 103 in Peru is not «Perú».
  const places = countries.filter(country => country.count / placed >= 0.2).slice(0, HABIT_PLACES).map(country => PLACE_LABELS[fold(country.label)] ?? country.label);
  const titles = counted(revealed.map(row => row.title), 60).filter(title => title.count >= 2).slice(0, HABIT_TITLES).map(title => title.label);
  const industries = counted(revealed.map(row => row.industry)).filter(industry => industry.count >= Math.max(3, Math.ceil(revealed.length * 0.05)))
    .slice(0, HABIT_INDUSTRIES).map(industry => industry.label);
  return { contacts: revealed.length, places, titles, industries, phone: revealed.filter(row => row.phone).length * 2 >= revealed.length,
    revealedTitles: revealed.map(row => String(row.title || '').trim()).filter(Boolean),
    revealedIndustries: revealed.map(row => String(row.industry || '').trim()).filter(Boolean), levels: levelShares(revealed.map(row => row.title)),
    sizes: revealed.map(row => row.size).filter((size): size is number => typeof size === 'number' && size > 0) };
}

/**
 * A person's customer, moved to what they look for (dropHabits). Without habits it is the customer as it was.
 *   - Where: the countries they reveal in take the place of the declared ones. A «Perfil» that names a city or a region keeps it.
 *   - Who: a declared role stays when at least one in ten of the contacts revealed (two at least) are of its area («Gerente de
 *     Operaciones» goes for someone who only reveals people of human resources), and always with fewer than HABITS_DROP_MIN
 *     reveals; the titles they reveal most are added. The levels they reveal are noted for the picker (levelCaps).
 *   - Which companies: the industries they reveal most go first, and a declared one stays when at least one in twenty of the
 *     companies revealed (two at least) are of it or of its family (industry-families.ts). With fewer than HABITS_DROP_MIN
 *     companies whose industry is known, the declared ones stay and the revealed ones are added after them. Until 30 Dec 2026 they
 *     always stayed: thirteen people had the same five industries in their «Perfil», the company's, and someone who only revealed
 *     packaging, plastics and food got retail and mining every morning. A declared size goes when less than half of the companies
 *     revealed are of it.
 * `industryKey` says when two industries are the same one («Logística» and «logistics & supply chain»).
 */
export function followHabits(criteria: DropCriteria | null, habits: DropHabits | null, industryKey: (label: string) => string = fold): DropCriteria | null {
  if (!habits) return criteria;
  const note = { habits: { contacts: habits.contacts, ...(habits.phone ? { phone: true } : {}), ...(habits.levels ? { levels: habits.levels } : {}) } };
  if (!criteria) {
    return habits.titles.length ? { titles: habits.titles, industries: habits.industries, locations: habits.places.length ? habits.places : ['Chile'], sizes: [], source: 'contactos', ...note } : null;
  }
  const namesCountry = (place: string) => COUNTRIES.some(country => country.names.some(name => ` ${fold(place)} `.includes(` ${name} `)));
  const locations = habits.places.length && criteria.locations.every(namesCountry) ? habits.places : criteria.locations;

  const revealed = habits.revealedTitles.map(title => wordsOf([title], true));
  const lookedFor = (title: string) => {
    const area = wordsOf([title], true);
    // «Gerente General» names no area: it is a level, and stays. So does every declared role while the reveals are few.
    if (!area.size || habits.contacts < HABITS_DROP_MIN) return true;
    return revealed.filter(words => covered(area, words) >= 0.5).length >= Math.max(2, Math.ceil(habits.contacts * 0.1));
  };
  const same = (value: string) => [...wordsOf([value], false, false)].sort().join(' ');
  const merged = (first: string[], more: string[], max: number, key: (value: string) => string) => {
    const seen = new Set(first.map(key));
    return [...first, ...more.filter(value => !seen.has(key(value)) && seen.add(key(value)))].slice(0, max);
  };
  const kept = criteria.titles.filter(lookedFor);
  const titles = merged(kept, habits.titles, MAX_TITLES, same);

  const ranges = criteria.sizes.map(range => range.split(',').map(Number)).filter(range => range.length === 2 && range.every(Number.isFinite));
  const within = habits.sizes.filter(size => ranges.some(([min, max]) => size >= min && size <= max)).length;
  const sizes = ranges.length && habits.sizes.length >= HABITS_MIN / 2 && within * 2 < habits.sizes.length ? [] : criteria.sizes;

  const seen = habits.revealedIndustries.map(industryKey);
  const worked = (industry: string) => {
    const key = industryKey(industry);
    return !knownIndustry(key) || seen.filter(name => relatedIndustries(key, name)).length >= Math.max(2, Math.ceil(seen.length * 0.05));
  };
  // An industry in both goes by the name the person gave it.
  const asDeclared = (label: string) => criteria.industries.find(industry => industryKey(industry) === industryKey(label)) ?? label;
  const industries = seen.length >= HABITS_DROP_MIN ? merged([], [...habits.industries.map(asDeclared), ...criteria.industries.filter(worked)], MAX_INDUSTRIES, industryKey)
    : merged(criteria.industries, habits.industries, MAX_INDUSTRIES, industryKey);

  return { ...criteria, titles: titles.length ? titles : criteria.titles, industries: industries.length ? industries : criteria.industries, locations, sizes, ...note };
}

export type DropGroup = { criteria: DropCriteria; people: string[] };
const GROUP_TITLES = 6;
const GROUP_INDUSTRIES = 6;

/**
 * Who shares a search (idea del dueño, 29 oct 2026: each Apify search costs, however few it brings). Someone whose customer is
 * like a group's (half or more of the words of their titles and of their industries are the group's already, in a country it
 * searches) joins it, and the group's search takes their titles and industries too, up to 6 of each; the rest get a search of
 * their own. Someone who looks for companies of a size only joins a search of that size (30 Dec 2026): the group's is the one of
 * whoever opened it. The most common customer opens the first group. At most `maxGroups` searches: past that, each smaller group joins
 * the one most like it among those that search in its country, keeping that search; a country no search covers keeps its own.
 * The largest groups come first, so a tight budget pays for them.
 */
export function groupDropPeople(people: Array<{ id: string; criteria: DropCriteria }>, maxGroups: number): DropGroup[] {
  type Group = DropGroup & { titles: Set<string>; industries: Set<string>; places: Set<string>; first: number };
  const counts = new Map<string, number>();
  for (const person of people) counts.set(criteriaKey(person.criteria), (counts.get(criteriaKey(person.criteria)) || 0) + 1);
  const ordered = people.map((person, index) => ({ ...person, index }))
    .sort((a, b) => counts.get(criteriaKey(b.criteria))! - counts.get(criteriaKey(a.criteria))! || a.index - b.index);
  const groups: Group[] = [];
  const sizeKey = (criteria: DropCriteria) => [...criteria.sizes].sort().join('|');
  const likeness = (titles: Set<string>, industries: Set<string>, places: Set<string>, group: Group) =>
    [...places].some(place => group.places.has(place)) ? { titles: covered(titles, group.titles), industries: covered(industries, group.industries) } : null;
  for (const person of ordered) {
    const { titles, industries, locations } = person.criteria;
    const words = { titles: wordsOf(titles, true), industries: wordsOf(industries, false), places: placesOf(locations) };
    let best: Group | null = null, bestScore = -1;
    for (const group of groups) {
      const like = likeness(words.titles, words.industries, words.places, group);
      if (!like || sizeKey(person.criteria) !== sizeKey(group.criteria) || like.titles < 0.5 || like.industries < 0.5 || like.titles + like.industries <= bestScore) continue;
      best = group; bestScore = like.titles + like.industries;
    }
    if (!best) {
      groups.push({ criteria: { ...person.criteria, titles: titles.slice(0, GROUP_TITLES), industries: industries.slice(0, GROUP_INDUSTRIES) },
        people: [person.id], ...words, first: person.index });
      continue;
    }
    best.people.push(person.id);
    // «Jefes de operaciones» is «Jefe de Operaciones» already: compared by their words, in singular.
    const same = (value: string) => [...wordsOf([value], false, false)].sort().join(' ');
    const add = (current: string[], more: string[], max: number) => {
      const seen = new Set(current.map(same));
      return [...current, ...more.filter(value => !seen.has(same(value)) && seen.add(same(value)))].slice(0, max);
    };
    best.criteria = { ...best.criteria, titles: add(best.criteria.titles, titles, GROUP_TITLES), industries: add(best.criteria.industries, industries, GROUP_INDUSTRIES) };
    best.titles = wordsOf(best.criteria.titles, true);
    best.industries = wordsOf(best.criteria.industries, false);
  }
  const bySize = (a: Group, b: Group) => b.people.length - a.people.length || a.first - b.first;
  const sorted = groups.slice().sort(bySize);
  const kept = sorted.slice(0, Math.max(1, maxGroups));
  for (const extra of sorted.slice(kept.length)) {
    const target = kept.map(group => {
      const like = likeness(extra.titles, extra.industries, extra.places, group);
      return { group, score: like ? like.titles + like.industries + 1 : 0 };
    }).sort((a, b) => b.score - a.score || bySize(a.group, b.group))[0];
    // No search left looks in their country: they keep one of their own, past the maximum. Joining the largest group gave
    // someone who works Colombia the contacts of a search in Chile (27 Nov 2026); a search more costs less than that.
    if (!target.score) { kept.push(extra); continue; }
    target.group.people.push(...extra.people);
  }
  return kept.sort(bySize).map(({ criteria, people: members }) => ({ criteria, people: members }));
}

/** A contact found, with what the server needs to choose (the email and LinkedIn only as keys to skip known people). */
export type DropCandidate = Omit<DropItem, 'why' | 'research' | 'draft' | 'savedLeadId' | 'summary' | 'fit' | 'reasons' | 'approach'>
  & { emailKey: string | null; linkedinKey: string | null; about: string | null };
export type KnownPeople = { emails: Set<string>; linkedins: Set<string>; leadIds: Set<string>;
  /** The companies (companyKey) already offered to someone of the team today: another person does not get the same one while others are left. */
  companies?: Set<string> };

/**
 * A company by its name, for telling two people's contacts at the same one (18 Nov 2026: four sellers got someone of the same
 * retailer the same morning, as «Walmart» and «Walmart Chile»): folded, without its legal form, its country or its marks.
 */
export function companyKey(name: string | null | undefined): string {
  let value = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[®™©]/g, '').replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
  for (let before = ''; before !== value;) {
    before = value;
    // «Banco de Chile» keeps its country: it is its name, not where a branch is.
    value = value.replace(/\s+(s\s?a|spa|ltda|limitada|e\s?i\s?r\s?l|inc|corp|llc|ltd)$/, '').replace(/(?<!(^|\s)(de|del|of))\s+(chile|peru|colombia|latam)$/, '').trim();
  }
  return value;
}
/** The keys a candidate's company goes by: its site and its name (Apollo's free search names no site, so the name tells them apart too). */
export function companyKeys(item: { domain?: string | null; company?: string | null; leadId: string }): string[] {
  const keys = [item.domain ? fold(item.domain) : '', companyKey(item.company)].filter(Boolean);
  return keys.length ? keys : [fold(item.leadId)];
}

// The country domains of the places a team may search in (and of its neighbours): the search filters by where the PERSON is,
// so a Mexican company with someone in Santiago («gou.mx») came out as a contact «en Santiago».
const COUNTRIES: Array<{ domain: string; names: string[] }> = [
  { domain: 'cl', names: ['chile'] }, { domain: 'mx', names: ['mexico'] }, { domain: 'ar', names: ['argentina'] }, { domain: 'pe', names: ['peru'] },
  { domain: 'br', names: ['brasil', 'brazil'] }, { domain: 'uy', names: ['uruguay'] }, { domain: 'py', names: ['paraguay'] }, { domain: 'bo', names: ['bolivia'] },
  { domain: 'ec', names: ['ecuador'] }, { domain: 've', names: ['venezuela'] }, { domain: 'co', names: ['colombia'] }, { domain: 'es', names: ['espana', 'spain'] },
  { domain: 'pt', names: ['portugal'] }, { domain: 'gt', names: ['guatemala'] }, { domain: 'cr', names: ['costa rica'] }, { domain: 'pa', names: ['panama'] },
  { domain: 'do', names: ['republica dominicana'] },
];
/** The country a company domain belongs to (`.mx`, `.com.ar`), when it says one; `.co` alone is how many startups end, so only `.com.co` and the like are Colombian. */
function domainCountry(domain: string | null | undefined) {
  const labels = fold(String(domain || '')).split('.').filter(Boolean);
  const tld = labels[labels.length - 1];
  if (!tld) return null;
  if (tld === 'co') return labels.length > 2 && ['com', 'net', 'org', 'gov', 'edu'].includes(labels[labels.length - 2]) ? 'co' : null;
  return COUNTRIES.some(country => country.domain === tld) ? tld : null;
}
/**
 * A company whose domain belongs to a country the search did not ask for («gou.mx» for «Chile»). Only when the places name a country
 * we know («Chile», «Perú»): «Santiago» alone, or a `.com`, says nothing, and nothing is left out for that.
 */
export function foreignDomain(domain: string | null | undefined, locations: string[]) {
  const own = domainCountry(domain);
  if (!own) return false;
  const asked = new Set(COUNTRIES.filter(country => locations.some(place => country.names.some(name => ` ${fold(place)} `.includes(` ${name} `)))).map(country => country.domain));
  return asked.size > 0 && !asked.has(own);
}

/** Who of a search may be offered at all: with an email, and nobody the team already has or got in an earlier drop. */
export const usableDrops = (candidates: DropCandidate[], known: KnownPeople) => candidates.filter(item => item.hasEmail
  && !known.leadIds.has(item.leadId)
  && !(item.emailKey && known.emails.has(item.emailKey))
  && !(item.linkedinKey && known.linkedins.has(item.linkedinKey)));

/**
 * `size` contacts (DROP_SIZE) for each person of a group, different for each: only people with an email, none the team
 * already has or got in an earlier drop, no company from another country than the one asked, one per company for each person
 * and, while there are enough, a company nobody else in the group got. People with a phone and with a title closer to the
 * criteria go first: to each person's own (`criteriaOf`) when a group shares a search.
 */
export function assignDrops(candidates: DropCandidate[], people: string[], known: KnownPeople, criteria: DropCriteria, size = DROP_SIZE,
  criteriaOf?: (person: string) => DropCriteria) {
  const closenessTo = (target: DropCriteria) => {
    const titleWords = target.titles.map(title => new Set(fold(title).split(' ').filter(word => word.length > 2)));
    return (title: string | null) => {
      const words = new Set(fold(title || '').split(' '));
      return Math.max(0, ...titleWords.map(set => [...set].filter(word => words.has(word)).length / Math.max(1, set.size)));
    };
  };
  const usable = usableDrops(candidates, known);
  const ranked = new Map(people.map(person => {
    const own = criteriaOf?.(person) ?? criteria;
    const closeness = closenessTo(own);
    // A phone that came with the search (Leads Finder) costs nothing more, so it goes first. Apollo only says it has one, to look up
    // for credits: that goes first for whoever asks for the phone with every contact (criteria.habits), and for nobody else.
    const phone = (item: DropCandidate) => Number(item.hasPhone && (item.provider !== 'apollo' || Boolean(own.habits?.phone)));
    return [person, usable.filter(item => !foreignDomain(item.domain, own.locations))
      .sort((a, b) => phone(b) - phone(a) || closeness(b.title) - closeness(a.title) || a.leadId.localeCompare(b.leadId))];
  }));
  const taken = new Set<string>(), usedCompanies = new Set<string>(known.companies || []);
  const out = new Map<string, DropCandidate[]>(people.map(person => [person, []]));
  // Round robin: each person takes one at a time, so the best contacts are shared out instead of going to the first person.
  for (const strict of [true, false]) {
    for (let round = 0; round < size; round++) {
      for (const person of people) {
        const mine = out.get(person)!;
        if (mine.length > round) continue;
        const companies = new Set(mine.flatMap(companyKeys));
        const pick = ranked.get(person)!.find(item => !taken.has(item.leadId) && !companyKeys(item).some(key => companies.has(key))
          && (!strict || !companyKeys(item).some(key => usedCompanies.has(key))));
        if (!pick) continue;
        taken.add(pick.leadId); for (const key of companyKeys(pick)) usedCompanies.add(key); mine.push(pick);
      }
    }
  }
  return out;
}

/** What the finder makes of a candidate for one person: how its title relates to the customer's roles, and a score from 0 to 100. */
export type DropScore = { titleClass: 'exact' | 'similar' | 'related'; score: number;
  /** Someone of the area who does not decide but can say who does, or introduce the person: offered in the slots that are not the customer's own roles. */
  role?: 'refer' };
const PHONE_BONUS = 10;
/**
 * The kinds of role a customer names, by the words of their area: «Gerente de Personas» and «Gerente de Recursos Humanos» are one,
 * «Jefe de Operaciones» another. A role that names no area («Gerente General») is none.
 */
function titleAreas(titles: string[]) {
  const areas = new Map<string, Set<string>>();
  for (const title of titles) { const words = wordsOf([title], true); if (words.size) areas.set([...words].sort().join(' '), words); }
  return [...areas.values()];
}
/** The area of the customer a title is of (its place in `areas`): the one it covers best, the most specific on a tie; -1 for none. */
function areaOf(title: string | null | undefined, areas: Array<Set<string>>) {
  const words = wordsOf([String(title || '')], true);
  let best = -1, bestScore = 0;
  areas.forEach((area, index) => {
    const score = covered(area, words);
    if (score >= 0.5 && (score > bestScore || (score === bestScore && area.size > areas[best].size))) { best = index; bestScore = score; }
  });
  return best;
}
/**
 * The score from which someone of another kind of role takes the place of one more of a kind that already has its share of the
 * drop (pickRankedDrops): what a title of the customer's gets before the model reads it, a little under.
 */
export const MIX_FLOOR = 55;

/** What a contact's place in a drop is: the kind of role of the customer it is of (titleAreas) and its level (titleLevel). */
function slotOf(title: string | null | undefined, areas: Array<Set<string>>) {
  return { area: areas.length > 1 ? areaOf(title, areas) : -1, level: titleLevel(title) };
}
/**
 * The reserves in the order the judge of the drop should read them (lead-drop-gate.ts, writeDrop): for each contact to replace,
 * first one of its own kind of role and level, then one of its kind, then the rest as the finder ranked them. On 7 Dec 2026 the
 * replacements came from the first reserves whatever their role, and a drop mixed by the finder ended with five heads of
 * operations of six.
 */
export function sparesFor<T extends { leadId: string; title?: string | null }>(low: T[], spares: T[], criteria: Pick<DropCriteria, 'titles'>): T[] {
  const areas = titleAreas(criteria.titles);
  const used = new Set<string>(), out: T[] = [];
  const take = (fits: (slot: ReturnType<typeof slotOf>, mine: ReturnType<typeof slotOf>) => boolean) => {
    for (const item of low) {
      const mine = slotOf(item.title, areas);
      const spare = spares.find(candidate => !used.has(candidate.leadId) && fits(slotOf(candidate.title, areas), mine));
      if (spare) { used.add(spare.leadId); out.push(spare); }
    }
  };
  take((slot, mine) => slot.area === mine.area && slot.level === mine.level);
  take((slot, mine) => slot.area === mine.area);
  return [...out, ...spares.filter(spare => !used.has(spare.leadId))];
}
/**
 * Who takes each place given up (`low`, the lowest first), from the replacements the judge passed (`good`, the best first): one
 * of the same kind of role and level, else of the same kind, else the best left. At most one for each place.
 */
export function pairReplacements<T extends { leadId: string; title?: string | null }>(low: T[], good: T[], criteria: Pick<DropCriteria, 'titles'>): T[] {
  const areas = titleAreas(criteria.titles);
  const left = [...good], out: T[] = [];
  for (const item of low) {
    if (!left.length) break;
    const mine = slotOf(item.title, areas);
    const index = [left.findIndex(spare => { const slot = slotOf(spare.title, areas); return slot.area === mine.area && slot.level === mine.level; }),
      left.findIndex(spare => slotOf(spare.title, areas).area === mine.area), 0].find(found => found >= 0)!;
    out.push(...left.splice(index, 1));
  }
  return out;
}
/** How many of a drop are roles next to the customer's («explore»): none in a drop of one or two, about three in ten of a larger one. */
export const exploreSlots = (size: number) => (size >= 3 ? Math.max(1, Math.round(size * 0.3)) : 0);

/**
 * `size` contacts for each person, by the finder's score instead of the words of the title (assignDrops): the customer's own roles
 * first («exact» and «similar»), and the last slots (exploreSlots) for roles next to them («related»), so the team learns whether
 * they work. The rest is as assignDrops: only people with an email, nobody the team has or got before, no company from another
 * country, one per company for each person and, while there are enough, a company nobody else in the group got. Someone the finder
 * left without a score is not offered. Each pick says whether it is an exploration.
 *
 * Since 3 Dec 2026 a drop is also a mix, of two kinds, while there is someone else worth offering (a score of MIX_FLOOR or more):
 *   - of the customer's kinds of role (titleAreas): none takes more than its share, the drop's size over the kinds, rounded up. That
 *     day one person got six «Chief of Operations» of six, with human resources and recruitment in their «Perfil» too.
 *   - of the levels the person reveals (levelCaps, for whoever has habits): management, heads of area and staff each take no more
 *     than their share of what the person reveals.
 */
export function pickRankedDrops(candidates: DropCandidate[], people: string[], known: KnownPeople, size: number, deps: {
  criteriaOf: (person: string) => DropCriteria;
  scoreOf: (person: string, item: DropCandidate) => DropScore | null;
}) {
  const usable = usableDrops(candidates, known);
  const lists = new Map(people.map(person => {
    const own = deps.criteriaOf(person);
    // Someone who asks for the phone with every contact (criteria.habits) gets first, among contacts as good, the ones whose
    // direct phone the search has: ten points of a hundred, so a phone never puts a poor fit before a good one.
    const caps = own.habits?.levels ? levelCaps(own.habits.levels, size) : null;
    const areas = titleAreas(own.titles);
    const scored = usable.filter(item => !foreignDomain(item.domain, own.locations))
      .map(item => ({ item, score: deps.scoreOf(person, item) }))
      .filter((entry): entry is { item: DropCandidate; score: DropScore } => Boolean(entry.score))
      .map(entry => ({ ...entry, rank: entry.score.score + (own.habits?.phone && entry.item.hasPhone ? PHONE_BONUS : 0),
        area: areas.length > 1 ? areaOf(entry.item.title, areas) : -1, level: caps ? titleLevel(entry.item.title) : null }))
      .sort((a, b) => b.rank - a.rank || a.item.leadId.localeCompare(b.item.leadId));
    const deciding = scored.filter(entry => entry.score.role !== 'refer');
    return [person, { core: deciding.filter(entry => entry.score.titleClass !== 'related'), explore: deciding.filter(entry => entry.score.titleClass === 'related'),
      refer: scored.filter(entry => entry.score.role === 'refer'), caps, quota: areas.length > 1 ? Math.ceil(size / areas.length) : Infinity,
      perArea: new Map<number, number>(), perLevel: new Map<TitleLevel, number>() }];
  }));
  const taken = new Set<string>(), usedCompanies = new Set<string>(known.companies || []);
  const out = new Map<string, Array<DropCandidate & { track?: 'explore'; role?: 'refer' }>>(people.map(person => [person, []]));
  const exploring = exploreSlots(size);
  for (const strict of [true, false]) {
    for (let round = 0; round < size; round++) {
      for (const person of people) {
        const mine = out.get(person)!;
        if (mine.length > round) continue;
        const companies = new Set(mine.flatMap(companyKeys));
        const free = (entry: { item: DropCandidate }) => !taken.has(entry.item.leadId) && !companyKeys(entry.item).some(key => companies.has(key))
          && (!strict || !companyKeys(entry.item).some(key => usedCompanies.has(key)));
        const { core, explore, refer, caps, quota, perArea, perLevel } = lists.get(person)!;
        // The last slots are for who can refer the person to whoever decides and, without any, for roles next to the customer's; a
        // list that ran out is filled from the next one.
        const wanted = round >= size - exploring ? [refer, explore, core] : [core, explore, refer];
        const first = (fits: (entry: typeof core[number]) => boolean) => wanted[0].find(fits) ?? wanted[1].find(fits) ?? wanted[2].find(fits);
        const within = (entry: typeof core[number]) => (entry.area < 0 || (perArea.get(entry.area) || 0) < quota)
          && (!caps || !entry.level || (perLevel.get(entry.level) || 0) < caps[entry.level]);
        const best = first(free);
        if (!best) continue;
        // One more of a kind of role or of a level that has its share already: someone else first, when there is one worth offering.
        const pick = within(best) ? best : first(entry => free(entry) && within(entry) && entry.rank >= MIX_FLOOR) ?? best;
        taken.add(pick.item.leadId); for (const key of companyKeys(pick.item)) usedCompanies.add(key);
        if (pick.area >= 0) perArea.set(pick.area, (perArea.get(pick.area) || 0) + 1);
        if (pick.level) perLevel.set(pick.level, (perLevel.get(pick.level) || 0) + 1);
        mine.push(pick.score.role === 'refer' ? { ...pick.item, role: 'refer' } : pick.score.titleClass === 'related' ? { ...pick.item, track: 'explore' } : pick.item);
      }
    }
  }
  return out;
}

// The linking words LinkedIn titles often capitalize («Jefe De Reclutamiento Y Selección»).
const LINKING = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'e', 'o', 'u', 'en', 'a', 'al', 'para', 'por', 'con']);
/** A title as people write it: «Jefe De Ventas Y Marketing» → «Jefe de Ventas y Marketing». One in capitals stays as it is. */
export function tidyTitle(title: string | null | undefined) {
  const value = String(title || '').replace(/\s+/g, ' ').trim();
  if (!/\p{Ll}/u.test(value)) return value || null;
  return value.split(' ').map((word, index) => index && LINKING.has(word.toLowerCase()) && /^\p{Lu}\p{Ll}*$/u.test(word) ? word.toLowerCase() : word).join(' ');
}

/** A company with its legal form as Chile writes it: «Logistica S.a.» → «Logistica S.A.», «Rutas Spa» → «Rutas SpA». */
export function tidyCompany(name: string | null | undefined) {
  const value = String(name || '').replace(/\s+/g, ' ').trim();
  return value.replace(/\bS\.\s?A\.?$/i, 'S.A.').replace(/\bSpa$/i, 'SpA').replace(/\bLtda\.?$/i, 'Ltda.').replace(/\bE\.?I\.?R\.?L\.?$/i, 'EIRL') || null;
}

/**
 * «Calza con tu cliente ideal por su cargo y su rubro (retail), en Santiago»: why the contact fits, from what matched, without
 * repeating the role the screen shows beside it. With the fit (dropFit), only the industry and the place that do match: a
 * company in «sector público» for a customer in retail is not a reason (it said so until 3 Nov 2026, next to a table that said «No calza»).
 */
export function whyText(item: Pick<DropItem, 'title' | 'industry' | 'city' | 'track' | 'role' | 'expanded'>, criteria: DropCriteria, fit?: DropFit[]) {
  const source = criteria.source === 'perfil' ? 'tu cliente ideal' : criteria.source === 'equipo' ? 'el cliente ideal de tu equipo'
    : criteria.source === 'empresa' ? 'el cliente ideal de tu empresa' : 'los contactos que guarda tu equipo';
  const fits = (criterion: DropFit['criterion']) => {
    const entry = fit?.find(candidate => candidate.criterion === criterion);
    return !entry || entry.match === 'yes' || entry.match === 'partial';
  };
  // From an industry next to the customer's, because theirs had few people left: said first, so nobody takes it for a mistake.
  if (item.expanded) {
    const what = item.role === 'refer' ? 'Trabaja en el área que buscas: no decide la compra, pero puede decirte quién la ve o presentarte'
      : item.track === 'explore' ? 'Su cargo es vecino a los que buscas' : 'Su cargo es de los que buscas';
    return `${what}. Su empresa es de un rubro vecino a los tuyos (${item.expanded.toLowerCase()}): ampliamos la búsqueda porque de tus rubros ya te mostramos a casi todos.`;
  }
  // Someone of the area who does not decide: said as what they are for, so nobody takes a junior role for a mistake.
  if (item.role === 'refer') {
    const where = [item.industry && fits('Rubro') ? `en tu rubro objetivo (${item.industry.toLowerCase()})` : null, item.city && fits('Lugar') ? `en ${item.city}` : null].filter(Boolean).join(', ');
    return `Trabaja en el área que buscas${where ? `, ${where}` : ''}: no decide la compra, pero puede decirte quién la ve o presentarte.`;
  }
  // A role next to the customer's (the finder's exploration): said as what it is, so nobody takes it for a mistake.
  if (item.track === 'explore') {
    const where = [item.industry && fits('Rubro') ? `en tu rubro objetivo (${item.industry.toLowerCase()})` : null, item.city && fits('Lugar') ? `en ${item.city}` : null].filter(Boolean).join(', ');
    return `Su cargo es vecino a los que buscas${where ? `, ${where}` : ''}: te lo proponemos para probar si también te sirve.`;
  }
  // The title is what the search asked for, similar titles included: our word match is no reason to doubt it.
  const matched = [item.title ? 'su cargo' : null, item.industry && fits('Rubro') ? `su rubro (${item.industry.toLowerCase()})` : null].filter(Boolean).join(' y ');
  return `Calza con ${source}${matched ? ` por ${matched}` : ''}${item.city && fits('Lugar') ? `, en ${item.city}` : ''}.`;
}

/** The facts the research starts from: what the company does (the actor's description, summarized when there is one), size and place. */
export function researchFacts(item: Pick<DropCandidate, 'company' | 'industry' | 'size' | 'city' | 'about'>) {
  const facts: string[] = [];
  if (item.about) facts.push(item.about);
  const size = item.size ? `${item.size.toLocaleString('es-CL')} personas` : null;
  const where = [item.industry, size, item.city].filter(Boolean).join(' · ');
  if (where) facts.push(where);
  return facts.slice(0, 3);
}

// ─── Who the person is and how they fit, for the report ──────────────────────────────────────────────────────────────

// Leads Finder's levels (actor-enums.ts) and areas («functional_level»), as the report says them.
const SENIORITIES: Record<string, string> = {
  founder: 'Fundador o fundadora', owner: 'Dueño o dueña', c_suite: 'Alta dirección', partner: 'Socio o socia', vp: 'Vicepresidencia',
  director: 'Dirección', head: 'Jefatura de área', manager: 'Gerencia o jefatura', senior: 'Profesional senior', entry: 'Profesional', trainee: 'En práctica',
};
const DEPARTMENTS: Record<string, string> = {
  human_resources: 'Recursos humanos', sales: 'Ventas', operations: 'Operaciones', finance: 'Finanzas', accounting: 'Contabilidad', marketing: 'Marketing',
  engineering: 'Ingeniería', information_technology: 'Tecnología', legal: 'Legal', administrative: 'Administración', c_suite: 'Alta dirección',
  product_management: 'Producto', consulting: 'Consultoría', education: 'Educación', medical_health: 'Salud', support: 'Soporte',
  customer_service: 'Atención al cliente', purchasing: 'Compras', procurement: 'Compras', logistics: 'Logística', supply_chain: 'Logística',
  design: 'Diseño', data_science: 'Datos', business_development: 'Desarrollo de negocios', security: 'Seguridad',
};
const humanize = (value: string) => { const words = value.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim(); return words ? words.charAt(0).toLocaleUpperCase('es-CL') + words.slice(1) : null; };
export const seniorityLabel = (value: string | null | undefined) => value ? SENIORITIES[fold(value)] ?? humanize(value) : null;
export const departmentLabel = (value: string | null | undefined) => value ? DEPARTMENTS[fold(value)] ?? humanize(value) : null;

/** «Santiago, Región Metropolitana, Chile»: the region in Spanish (Leads Finder says «Santiago Metropolitan Region»), nothing twice. */
export function placeLabel(item: Pick<DropItem, 'city' | 'state' | 'country'>) {
  const state = String(item.state || '').trim().replace(/^santiago metropolitan region$/i, 'Región Metropolitana').replace(/^(.+) region$/i, 'Región de $1');
  const parts = [item.city, state, item.country].map(value => String(value || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  return parts.filter((part, index) => parts.findIndex(other => fold(other) === fold(part)) === index).join(', ') || null;
}

const wantedOf = (values: string[]) => values.length > 3 ? `${values.slice(0, 3).join(', ')} y ${values.length - 3} más` : values.join(', ');
/** «51 a 200 personas», for a size as «Perfil» keeps it (PROFILE_SIZES). */
function sizeRangeLabel(range: string) {
  const [min, max] = range.split(',').map(Number);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return max >= 1_000_000 ? `Más de ${(min - 1).toLocaleString('es-CL')} personas` : `${min.toLocaleString('es-CL')} a ${max.toLocaleString('es-CL')} personas`;
}
/** Of the words a wanted value says, the share the contact's value has too; a title of levels only («Gerente General») is compared with its levels. */
function closest(wanted: string[], theirs: string, withoutLevels: boolean) {
  return Math.max(0, ...wanted.map(value => {
    const words = wordsOf([value], withoutLevels);
    return words.size ? covered(words, wordsOf([theirs], withoutLevels)) : covered(wordsOf([value], false), wordsOf([theirs], false));
  }));
}
const matchOf = (share: number): DropFit['match'] => share >= 1 ? 'yes' : share > 0 ? 'partial' : 'no';

/** An industry of the same family as a wanted one is at least in part it. */
const orRelated = (match: DropFit['match'], related: boolean): DropFit['match'] => match === 'no' && related ? 'partial' : match;

/**
 * How the contact fits the customer it was chosen for, criterion by criterion: the title and the industry by their words (an
 * industry also when the search names it the same, `sameIndustry`), the place by name or by country, and the size by range.
 * A criterion the customer leaves open is left out; one the search brought no data for says so.
 */
export function dropFit(item: Pick<DropItem, 'title' | 'industry' | 'size' | 'city' | 'state' | 'country'>, criteria: DropCriteria,
  sameIndustry?: (wanted: string) => boolean | 'related'): DropFit[] {
  const fit: DropFit[] = [];
  const unknown = (criterion: DropFit['criterion'], wanted: string): DropFit => ({ criterion, theirs: 'Sin dato', wanted, match: 'unknown' });
  if (criteria.titles.length) {
    const wanted = wantedOf(criteria.titles);
    fit.push(item.title ? { criterion: 'Cargo', theirs: item.title, wanted, match: matchOf(closest(criteria.titles, item.title, true)) } : unknown('Cargo', wanted));
  }
  if (criteria.industries.length) {
    const wanted = wantedOf(criteria.industries);
    fit.push(item.industry ? { criterion: 'Rubro', theirs: item.industry, wanted,
      match: criteria.industries.some(value => sameIndustry?.(value) === true) ? 'yes'
        : orRelated(matchOf(closest(criteria.industries, item.industry, false)), criteria.industries.some(value => sameIndustry?.(value) === 'related')) } : unknown('Rubro', wanted));
  }
  if (criteria.locations.length) {
    const wanted = wantedOf(criteria.locations);
    const place = placeLabel(item);
    const asked = COUNTRIES.filter(country => criteria.locations.some(value => country.names.some(name => ` ${fold(value)} `.includes(` ${name} `))));
    const theirs = COUNTRIES.find(country => country.names.includes(fold(item.country || '')));
    const named = place && criteria.locations.some(value => ` ${fold(place).replace(/,/g, ' ')} `.includes(` ${fold(value)} `));
    // The search keeps to those places: a contact that names none of them is in a part of them («Las Condes» for «Santiago»).
    fit.push(!place ? unknown('Lugar', wanted) : { criterion: 'Lugar', theirs: place, wanted,
      match: named || (theirs && asked.includes(theirs)) ? 'yes' : theirs && asked.length ? 'no' : 'partial' });
  }
  if (criteria.sizes.length) {
    const wanted = criteria.sizes.map(sizeRangeLabel).filter(Boolean).join(' o ');
    const within = (size: number) => criteria.sizes.some(range => { const [min, max] = range.split(',').map(Number); return size >= min && size <= max; });
    fit.push(item.size ? { criterion: 'Tamaño', theirs: `${item.size.toLocaleString('es-CL')} personas`, wanted, match: within(item.size) ? 'yes' : 'no' } : unknown('Tamaño', wanted));
  }
  return fit;
}

/**
 * The fit once the company's industry is known. Apollo's free search brings none, so the fit is counted without it, and the judge
 * tells it while the drop is written (server/lead-drops.ts, writeDrop): from 16 Nov to 30 Dec 2026 the row said «Sin dato» of all of
 * them, with the industry in the same card.
 */
export function fitWithIndustry(item: Pick<DropItem, 'industry' | 'fit'>, industries: string[],
  sameIndustry?: (wanted: string) => boolean | 'related'): DropFit[] | undefined {
  if (!item.industry || !item.fit?.some(entry => entry.criterion === 'Rubro' && entry.match === 'unknown')) return item.fit;
  const [known] = dropFit({ title: null, size: null, city: null, state: null, country: null, industry: item.industry }, { titles: [], industries, locations: [], sizes: [], source: 'perfil' }, sameIndustry);
  return known ? item.fit.map(entry => entry.criterion === 'Rubro' ? known : entry) : item.fit;
}

/**
 * Apollo's free search often brings a contact without its company's industry, size or place: when the search kept to them (an
 * industry it knows by its tag, the sizes, the places), the contact is within them, and the fit says so instead of «Sin dato».
 */
export function searchedFit(fit: DropFit[], kept: { industry: boolean; size: boolean; place: boolean }): DropFit[] {
  const within: Partial<Record<DropFit['criterion'], boolean>> = { Rubro: kept.industry, Tamaño: kept.size, Lugar: kept.place };
  return fit.map(entry => entry.match === 'unknown' && within[entry.criterion] ? { ...entry, theirs: 'Dentro de lo que buscas', match: 'yes' } : entry);
}

// ─── In the morning alert: a table, the link and the PDF ────────────────────────────────────────────────────────────

const escape = (text: string) => text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
/** The contacts' own page inside the app: «Tus contactos de hoy», a screen of «Hoy» (since 16 Nov 2026; before, under «Buscar prospectos»). */
export const dropHref = (dropId: string) => `/dashboard/contactos/${encodeURIComponent(dropId)}`;

/**
 * The drop a link from an email names (server/lead-drop-link.ts: its first 16 bytes), read without checking it: only the server can
 * tell whether the link is good. The app uses it to know whether those are the contacts «Hoy» is showing.
 */
export function dropIdInLink(token: string): string | null {
  if (!/^[A-Za-z0-9_-]{48}$/.test(token)) return null;
  try {
    const raw = atob(token.replace(/-/g, '+').replace(/_/g, '/'));
    const hex = Array.from(raw.slice(0, 16), char => char.charCodeAt(0).toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  } catch { return null; }
}

/**
 * The drop's part of the email: each contact as a block (name, role and company, why), the button to see them and a note on
 * the PDF. With `heading: false` (the drop is all the email has) the title and its lead are left out.
 */
export function dropEmailSection(items: DropItem[], dropId: string, appUrl: string, options: { heading?: boolean; now?: Date; /** The page that needs no session (server/lead-drop-link.ts), in place of the app's. */ link?: string | null; /** What an email and a phone cost the organization (credit-prices.ts). */ prices?: CreditPrices;
  /** The person asks for the phone with every contact (criteria.habits): looking them up with their phones is the main button. */ phoneFirst?: boolean } = {}) {
  const link = options.link || `${appUrl.replace(/\/$/, '')}${dropHref(dropId)}`;
  // Several contacts (a team's plan): each with its campaign ready to approve, and its own way in.
  if (items.length > 1) return campaignEmailSection(items, link, { ...options, open: Boolean(options.link) });
  const one = items.length === 1;
  const heading = options.heading !== false;
  // Found with Apollo (since 3 Nov 2026), the email is looked up on saving: the email does not promise it is ready.
  const lookup = items.some(item => item.provider === 'apollo');
  const lead = lookup ? (one ? 'Tu contacto de hoy, elegido para ti' : `${items.length} contactos nuevos para ti`)
    : one ? 'Tu contacto de hoy, con su correo listo' : `${items.length} contactos nuevos para ti, con su correo listo`;
  const email = items.some(item => item.followUps?.length) ? 'un primer correo y tres seguimientos' : 'un primer correo sugerido';
  const research = one ? `En el PDF adjunto va por qué te lo recomendamos, quién es, su empresa y ${email}.`
    : `En el PDF adjunto va por qué te recomendamos a cada uno, quiénes son, sus empresas y ${email}.`;
  const text = [
    ...(heading ? [`${lead}:`] : []),
    ...items.map(item => `- ${dropName(item)}, ${[item.title, item.company].filter(Boolean).join(' en ')}. ${[item.why, item.reasons?.[0]].filter(Boolean).join(' ')}`),
    lookup ? `${one ? 'Míralo' : 'Míralos'}: ${link}` : `${one ? 'Míralo y guárdalo' : 'Míralos y guárdalos'} sin costo: ${link}`,
    lookup ? `${dropCostNote(items, options.prices)} ${research}` : research,
  ].join('\n');
  const block = (item: DropItem, index: number) => `<div style="padding:12px 0;${index ? 'border-top:1px solid #e5e7eb;' : ''}">`
    + `<p style="margin:0;font-size:17px;line-height:24px;font-weight:600;color:#111827">${escape(dropName(item))}</p>`
    + `<p style="margin:2px 0 0;font-size:14px;line-height:20px;color:#374151">${escape([item.title, item.company].filter(Boolean).join(' · '))}</p>`
    + `<p style="margin:6px 0 0;font-size:14px;line-height:20px;color:#6b7280">${escape(item.why)}</p>`
    // The first reason it is worth it for what the person sells (writeDrop): the rest, with the fit criterion by criterion, in the PDF.
    + (item.reasons?.[0] ? `<p style="margin:4px 0 0;font-size:14px;line-height:20px;color:#374151">${escape(item.reasons[0])}</p>` : '') + '</div>';
  // Laid on the email's page (src/lib/email-shell.ts): the title of the part, one white card with the contacts and their button, and
  // the small print under it.
  const html = (heading ? sectionTitle(`${lead}.`) : '')
    + emailCard(items.map(block).join('') + `<div style="margin:6px 0 0">${emailButton(link, one ? 'Ver y guardar' : `Ver y guardar los ${items.length}`)}</div>`, { padding: '8px 18px 10px' })
    + emailNote(`${escape(dropCostNote(items, options.prices))} ${research}`);
  return { text, html, link, summary: lookup ? (one ? 'Elegido para lo que vendes.' : 'Elegidos para lo que vendes.') : `Con su correo listo: ${one ? 'guárdalo' : 'guárdalos'} sin costo.` };
}

/** The title of the contacts inside an email that also brings the rest of the day: on the page, over their cards. Already escaped. */
const sectionTitle = (lead: string) => emailRow(emailLabel('Contacto del día')
  + `<p style="margin:4px 0 0;font-size:19px;line-height:26px;font-weight:700;color:#111827">${lead}</p>`, { padding: '14px 4px 12px' });
/** How long a contact whose research found nothing waits before it is tried again on opening. */
export const LATE_RESEARCH_RETRY_MS = 20 * 60 * 60 * 1000;
/**
 * A contact that reached the person without its research (19 Nov 2026: the search provider ran out of credits for two mornings and
 * 216 contacts went out with nothing about their companies): it has a company to look for, no brief, and was not tried in the last
 * hours. The app asks for it when the person opens their contacts.
 */
export function lacksResearch(item: Pick<DropItem, 'brief' | 'company' | 'researchedAt'>, now: Date = new Date()) {
  if (item.brief || !String(item.company || '').trim()) return false;
  const tried = item.researchedAt ? Date.parse(item.researchedAt) : NaN;
  return !Number.isFinite(tried) || now.getTime() - tried > LATE_RESEARCH_RETRY_MS;
}

/**
 * How much a contact is recommended, as it is said next to it («92 % recomendado»): the judge's percentage (lead-drop-gate.ts).
 * `level` is how strongly it is shown: only the clear ones (85 and over) get colour, so a page of contacts is not a page of badges.
 */
export function dropRecommendation(item: Pick<DropItem, 'recommendation'>): { pct: number; label: string; reason: string | null; level: 'high' | 'good' | 'fair' } | null {
  const pct = item.recommendation?.pct;
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return null;
  return { pct, label: `${pct} % recomendado`, reason: item.recommendation?.reason || null, level: pct >= 85 ? 'high' : pct >= 70 ? 'good' : 'fair' };
}
/** What a contact is, said next to its name: someone who can pass the message on, a profile to try, a neighbouring industry. */
const dropTag = (item: Pick<DropItem, 'role' | 'track' | 'expanded'>): { text: string; tone: EmailPillTone } | null =>
  item.role === 'refer' ? { text: 'Puede derivarte', tone: 'violet' } : item.track === 'explore' ? { text: 'Para explorar', tone: 'teal' } : item.expanded ? { text: 'Rubro vecino', tone: 'gray' } : null;

/** «el lun 16, el vie 20 y el mar 24 nov» would repeat the month: «lun 16 nov, vie 20 nov y mar 24 nov», joined as a sentence. */
const listed = (values: string[]) => values.length <= 1 ? values.join('') : `${values.slice(0, -1).join(', ')} y ${values[values.length - 1]}`;
/** How the search by company went that day (server/lead-drop-accounts.ts), said in a sentence or two; nothing for a drop without it. */
export function accountsLine(accounts: DropCriteria['accounts']) {
  if (!accounts || !accounts.fit) return null;
  const fit = accounts.fit === 1 ? '1 empresa calza' : `${accounts.fit} empresas calzan`;
  const opened = accounts.opened === 1 ? 'abrimos 1 para traer a su gente' : `abrimos ${accounts.opened} para traer a su gente`;
  const base = `Buscamos por empresa: ${fit} con lo que vendes${accounts.opened ? ` y hoy ${opened}, no solo a quien tiene el cargo exacto` : ''}.`;
  return accounts.expanded?.length
    ? `${base} De tus rubros ya te mostramos a casi todos, así que sumamos ${accounts.expanded.length === 1 ? 'un rubro vecino' : 'rubros vecinos'}: ${listed(accounts.expanded)}.`
    : base;
}
export const firstLines = (body: string, max: number) => { const flat = body.replace(/\s+/g, ' ').trim(); return flat.length > max ? `${flat.slice(0, max).replace(/\s+\S*$/, '')}…` : flat; };
/**
 * An email as its reader would get it, to read before it goes: «{{nombre}}» as the first name, «{{empresa}}» and «{{cargo}}» as the
 * contact's (the campaign fills them the same way when it sends). What is kept and changed is the text with its variables.
 */
export const dropEmailPreview = (text: string, item: Pick<DropItem, 'name' | 'company' | 'title'>) => text
  .replace(/\{\{\s*nombre\s*\}\}/g, dropName(item).split(' ')[0] || '').replace(/\{\{\s*empresa\s*\}\}/g, item.company || '').replace(/\{\{\s*cargo\s*\}\}/g, item.title || '');
/** «Claudio Sa***s» → «CS»: the first letter of the first two words of a name, whatever the search hid of the surname. */
export function dropInitials(item: Pick<DropItem, 'name'>) {
  const words = dropName(item).replace(/[^\p{L}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] || '') + (words[1]?.[0] || '')).toUpperCase() || '·';
}
/** A steady number under `count` for a contact: the tint it is shown with, the same in the app and in its emails. */
export const dropTint = (key: string, count: number) => [...key].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 9973, 7) % count;
/**
 * «Abrir en ANTON.IA»: the same contacts inside the app. Since 16 Nov 2026 the email's own address sends straight to their screen
 * under «Hoy» (src/app/contactos/[token]); until then this opened «Hoy» with the link (`/dashboard?contactos=`), which loaded «Hoy»
 * first and only then moved on (the owner: «me llevó a la página principal, luego cargó un rato y como que me llevó a otra parte»).
 */
export const dropAppHref = (link: string) => link.replace(/(\/contactos\/[A-Za-z0-9_-]{48})(?:[?#].*)?$/, '$1');
/** Where «Enriquecer los N» of the morning email sends: the page with that choice made and a button to confirm it, never the arrival. */
export const dropBulkHref = (link: string, phone: boolean) => `${link}?todos=${phone ? 'telefono' : 'correo'}`;
/** Where the morning email sends for one contact: its card on the drop's page, and its email looked up on arrival when it still has none. */
export const dropContactHref = (link: string, item: Pick<DropItem, 'leadId' | 'provider' | 'savedLeadId'>, open = false) =>
  `${link}?c=${encodeURIComponent(item.leadId)}${needsLookup(item) && !open ? '&enriquecer=1' : ''}`;

/**
 * The block of a drop of several contacts (12 Nov 2026): one card each, short enough to read on a phone. Why it is worth it, what is
 * happening at its company (with the source and the date the search gave), how to open, and its campaign: the first email's subject
 * and first lines, and when each follow-up would go if it started today. One button per contact, to its card: «Enriquecer y revisar»
 * looks its email up on arrival (1 credit) and shows the campaign to change or approve. The emails in full go in the PDF.
 */
function campaignEmailSection(items: DropItem[], link: string, options: { heading?: boolean; now?: Date; /** The link opens without a session: every step is a button on that page, never the arrival. */ open?: boolean; prices?: CreditPrices; phoneFirst?: boolean }) {
  const prices = options.prices ?? DEFAULT_CREDIT_PRICES;
  const heading = options.heading !== false;
  const now = options.now ?? new Date();
  const lookup = items.some(item => needsLookup(item));
  const written = items.some(item => item.draft);
  const lead = `${items.length} contactos nuevos para ti${written ? ', cada uno con su campaña lista' : ''}`;
  const cards = items.map(item => {
    const brief = item.brief;
    const why = brief?.fit || item.reasons?.[0] || item.why;
    const news = brief?.news ? `${brief.news.text.replace(/[.\s]+$/, '')}${[brief.news.source, brief.news.date].some(Boolean) ? ` (${[brief.news.source, brief.news.date].filter(Boolean).join(', ')})` : ''}.` : null;
    const newsNow = brief?.news ? { text: `${brief.news.text.replace(/[.\s]+$/, '')}.`, source: [brief.news.source, brief.news.date].filter(Boolean).join(' · ') || null } : null;
    const opener = brief?.opener || item.approach || null;
    const days = dropSchedule(item, now).slice(1).map(shortDay);
    const steps = days.length ? `primer correo y ${days.length === 1 ? '1 seguimiento' : `${days.length} seguimientos`}` : 'un correo';
    const campaign = item.draft ? { subject: dropEmailPreview(item.draft.subject, item), preview: firstLines(dropEmailPreview(item.draft.body, item), 150),
      followUps: days.length ? `${days.length === 1 ? 'Seguimiento' : `${days.length} seguimientos`} si no responde: ${listed(days)}.` : null } : null;
    // The step each contact is at: its email still to look up, its campaign to approve, already going, or (the email came with the search) to save.
    const action = needsLookup(item) ? `Enriquecer y revisar · ${creditsLabel(prices.email)}` : item.campaign ? 'Ver su campaña' : item.savedLeadId ? 'Revisar y aprobar' : 'Ver y guardar';
    return { item, why, news, newsNow, opener, campaign, steps, href: dropContactHref(link, item, options.open), action, recommended: dropRecommendation(item) };
  });
  // From the inbox the person chooses how to go on (15 Nov 2026, the owner: «la idea es que tenga la opción de continuar desde el mail
  // o desde la app»): all of them looked up at once, with their mobiles or without, or the same contacts inside the app. The answer to
  // «Enriquecer» comes back in this conversation (src/lib/lead-drop-ready-email.ts). One main button: the rest are outlined.
  const pending = items.filter(item => needsLookup(item)).length;
  const these = pending === items.length ? `los ${pending}` : `los ${pending} que faltan`;
  // Someone who calls (27 Nov 2026: six people asked for the phone with 260 of the 267 contacts they revealed, and the email offered
  // it as the second button): the phones are the main button, and the email alone the other one.
  const bulk = options.open ? {
    all: pending >= 2 ? (options.phoneFirst
      ? { label: `Enriquecer ${these} con teléfono · ${pending * prices.both} créditos`, href: dropBulkHref(link, true) }
      : { label: `Enriquecer ${these} · ${creditsLabel(pending * prices.email)}`, href: dropBulkHref(link, false) }) : null,
    phones: pending >= 2 ? (options.phoneFirst
      ? { label: `Solo sus correos · ${creditsLabel(pending * prices.email)}`, href: dropBulkHref(link, false) }
      : { label: `Con sus teléfonos · ${pending * prices.both} créditos`, href: dropBulkHref(link, true) }) : null,
    app: { label: 'Abrir en ANTON.IA', href: dropAppHref(link) },
    title: pending >= 2 ? 'Enriquécelos de una vez' : 'Sigue como prefieras',
    lead: pending >= 2
      ? 'Te respondemos en esta misma conversación con el correo de cada uno y su campaña lista para aprobar. Con teléfonos, también el guion de cada llamada.'
      : 'Desde este correo, con el botón de cada contacto, o desde la app.',
  } : null;
  const note = [lookup ? `Enriquecer busca su correo y usa ${creditsLabel(prices.email)} por contacto${bulk ? `; con su teléfono, ${prices.both} por ambos. Nada se cobra al abrir: confirmas en la página` : ''}.` : dropCostNote(items, prices),
    ...(written ? ['Al aprobar, los correos salen desde tu Gmail u Outlook y se detienen si responde.', 'Los correos completos van en el PDF adjunto.'] : [])].join(' ');
  const text = [
    ...(heading ? [`${lead}:`] : []),
    ...(bulk ? ['', `${bulk.title}. ${bulk.lead}`, ...[bulk.all, bulk.phones, bulk.app].filter((entry): entry is { label: string; href: string } => Boolean(entry)).map(entry => `${entry.label}: ${entry.href}`)] : []),
    ...cards.flatMap(({ item, why, news, opener, campaign, href, action, recommended }) => [
      '',
      `${dropName(item)}, ${[item.title, item.company].filter(Boolean).join(' en ')}${item.role === 'refer' ? ' (puede derivarte)' : item.track === 'explore' ? ' (para explorar)' : item.expanded ? ' (rubro vecino)' : ''}`,
      ...(recommended ? [`Recomendación: ${recommended.pct} %${recommended.reason ? `. ${recommended.reason}` : ''}`] : []),
      `Por qué: ${why}`,
      ...(news ? [`Ahora: ${news}`] : []),
      ...(opener ? [`Cómo abrir: ${opener}`] : []),
      ...(campaign ? [`Primer correo: «${campaign.subject}». ${campaign.preview}`, ...(campaign.followUps ? [campaign.followUps] : [])] : []),
      `${action}: ${href}`,
    ]),
    '',
    `Verlos todos: ${link}`,
    note,
  ].join('\n');
  // The card of a contact (16 Nov 2026, the redesign the owner asked for: «se siente como mucho texto y poco organizado»): who it is,
  // the one thing happening at its company, one line of why and its campaign in one line. How to open and the email itself are a
  // click away, on its page and in the PDF; the text version keeps them for the clients that show no HTML.
  //
  // Laid on the email's page (17 Nov 2026, src/lib/email-shell.ts): the blue card with the choice for all of them, a white card per
  // contact, and a way to see them together under the last one.
  const card = ({ item, why, newsNow, campaign, steps, href, action, recommended }: typeof cards[number]) => {
    const tag = dropTag(item);
    // The percentage opens the line of why: one more thing to read there, not one more badge by the name.
    const pct = recommended ? `${emailPill(escape(recommended.label), recommended.level === 'high' ? 'green' : recommended.level === 'good' ? 'teal' : 'gray')} &nbsp;` : '';
    return emailCard(emailPerson({ initials: escape(dropInitials(item)), tint: dropTint(item.leadId, EMAIL_AVATAR_TINTS), name: escape(dropName(item)),
      role: escape([item.title, item.company].filter(Boolean).join(' · ')), tag: tag?.text, tagTone: tag?.tone })
      + (newsNow ? emailCallout({ label: 'Ahora', body: escape(newsNow.text), foot: newsNow.source ? escape(newsNow.source) : null }) : '')
      + `<p style="margin:12px 0 0;font-size:14px;line-height:21px;color:#374151">${pct}${escape(why)}</p>`
      + (campaign ? `<p style="margin:12px 0 0;padding:12px 0 0;border-top:1px solid #f3f4f6;font-size:13px;line-height:20px;color:#4b5563">`
        + `${emailPill('Campaña lista', 'green')} &nbsp;«${escape(campaign.subject)}» · ${steps}</p>` : '')
      + `<div style="margin:14px 0 0">${emailButton(href, action, { quiet: Boolean(bulk?.all) })}</div>`, { padding: '18px 18px 10px' });
  };
  // One main button in the email. With all of them still to look up, the app is a quiet link under the two ways to do it.
  const choice = bulk ? emailCard(`<p style="margin:0;font-size:16px;line-height:22px;font-weight:700;color:#111827">${escape(bulk.title)}</p>`
    + `<p style="margin:4px 0 14px;font-size:14px;line-height:21px;color:#374151">${escape(bulk.lead)}</p>`
    + (bulk.all ? emailButton(bulk.all.href, bulk.all.label) : '') + (bulk.phones ? emailButton(bulk.phones.href, bulk.phones.label, { quiet: true }) : '')
    + (bulk.all ? `<p style="margin:4px 0 8px;font-size:13px;line-height:19px;color:#4b5563">¿Prefieres la app? <a href="${escape(bulk.app.href)}" style="color:#1d4ed8;font-weight:600;text-decoration:none">${escape(bulk.app.label)} &rsaquo;</a></p>`
      : emailButton(bulk.app.href, bulk.app.label, { quiet: true })), { tone: 'blue', padding: '18px 18px 10px' }) : '';
  const html = (heading ? sectionTitle(lead) : '')
    + choice
    + cards.map(card).join('')
    + emailRow(emailButton(link, `Ver los ${items.length} juntos`, { quiet: true }), { align: 'center', padding: '4px 4px 6px' })
    + emailNote(escape(note));
  return { text, html, link, summary: `${items.length} contactos nuevos${written ? ', cada uno con su campaña lista para aprobar' : ', elegidos para lo que vendes'}.` };
}

/**
 * A line written for whoever sells says what is known, never what the search did not find: «…; no hay evidencia disponible sobre dónde
 * opera» or «…, aunque la evidencia no detalla sus riesgos» is the model talking about its sources (seen on 12 Nov 2026, with a real
 * run for a team's «Ficha»). That clause goes; the whole line too when nothing worth reading is left before it.
 */
const ABOUT_SOURCES = /(?:\b(?:la|hay|sin|segun|según) evidencia\b|\bno (?:se|esta|está|estan|están|queda|quedan) (?:especific|detall|indic|inform|aclar|precis|mencion|sabe|conoce)\w*|\bno hay (?:informacion|información|datos|antecedentes|detalles)\b|\bsin (?:informacion|información|datos|antecedentes) (?:disponibles?|suficientes?)\b|\bse desconoce\b)/i;
export function withoutSourceTalk(line: string | null | undefined): string | null {
  const said = String(line ?? '').trim();
  if (!said) return null;
  if (!ABOUT_SOURCES.test(said)) return said;
  // The clauses of a sentence, as it joins them: «;», «, aunque…», «, pero…», «, si bien…».
  const kept: string[] = [];
  for (const clause of said.split(/\s*;\s*|,\s+(?=(?:aunque|pero|si bien)\b)/i)) {
    if (ABOUT_SOURCES.test(clause)) break;
    kept.push(clause);
  }
  const rest = kept.join('; ').replace(/[\s,;:.]+$/, '');
  return rest.length >= 20 ? `${rest}.` : null;
}

/** «Tu contacto de hoy: Gerente de Personas en Ripley»; with more than one, how many. */
export function dropSubject(items: Array<Pick<DropItem, 'title' | 'company'> & { draft?: unknown }>, options: { /** For someone who has not opened the app in a while (AWAY_DAYS). */ away?: boolean;
  /** The workspace they are for, said to whoever gets contacts in more than one: two emails a morning that read alike. */ team?: string | null } = {}) {
  if (items.length !== 1) {
    if (options.team) return `${items.length} contactos nuevos de ${options.team} para ti`;
    if (!options.away) return `${items.length} contactos nuevos para ti`;
    // Who has not come in for a while reads what is waiting, by the first of them, and that the work is done (18 Nov 2026).
    const who = [items[0]?.title, items[0]?.company].filter(Boolean).join(' en ');
    const rest = items.length - 1;
    const done = items.some(item => item.draft) ? 'con su correo ya escrito' : 'elegidos para ti';
    const named = who ? `${who} y ${rest} ${rest === 1 ? 'contacto' : 'contactos'} más, ${done}` : '';
    return named && named.length <= 110 ? named : `${items.length} contactos ${done}`;
  }
  const who = [items[0].title, items[0].company].filter(Boolean).join(' en ');
  return who ? `Tu contacto de hoy: ${who}`.slice(0, 120) : 'Tu contacto de hoy';
}

/**
 * The subject of a drop's conversation: the one its morning email left with when it was not the usual one (kept in the drop's
 * criteria by server/daily-alerts.ts), so every answer in that conversation carries the same and stays in it.
 */
export const dropThreadSubject = (drop: { criteria?: { subject?: string | null } | null; items: Array<Pick<DropItem, 'title' | 'company'>> }) =>
  String(drop.criteria?.subject || '').trim() || dropSubject(drop.items);
