import { dayInZone, dayStartInZone, shiftDay, ADMIN_TIME_ZONE } from '@/lib/admin/chile-time';

/**
 * When an automatic email may go out (30 Dec 2026): on working days in Chile, from 8:00 to 20:00. A follow-up is due so many days
 * after the one before, whatever day that is, and nobody looked at which: in December about a hundred of a team's went out on a
 * Saturday, a Sunday, 25 December or at night, where nobody reads them. What a person sends by hand goes when they say.
 *
 * Pure: the holidays come from the law's rules, so no year has to be added by hand.
 */
export const SEND_FROM_HOUR = 8;
export const SEND_TO_HOUR = 20;

const weekdayOf = (day: string) => new Date(`${day}T12:00:00.000Z`).getUTCDay();
const pad = (value: number) => String(value).padStart(2, '0');

/** Easter Sunday (Meeus/Jones/Butcher). */
function easter(year: number) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  return `${year}-${pad(Math.floor(n / 31))}-${pad((n % 31) + 1)}`;
}
/** 29 June and 12 October move to a Monday (Ley 19.668): that week's from Tuesday to Thursday, the next one's from a Friday. */
function toMonday(day: string) {
  const weekday = weekdayOf(day);
  return weekday >= 2 && weekday <= 4 ? shiftDay(day, 1 - weekday) : weekday === 5 ? shiftDay(day, 3) : day;
}

const byYear = new Map<number, Set<string>>();
/** The public holidays of a year in Chile, as «YYYY-MM-DD». An election day, set by its own law, is always a Sunday. */
export function chileHolidays(year: number): Set<string> {
  const kept = byYear.get(year);
  if (kept) return kept;
  const on = (monthDay: string) => `${year}-${monthDay}`;
  const sunday = easter(year);
  const days = new Set([
    on('01-01'), shiftDay(sunday, -2), shiftDay(sunday, -1), on('05-01'), on('05-21'),
    // The winter solstice, Indigenous Peoples' Day (Ley 21.357).
    on(year % 4 < 2 ? '06-20' : '06-21'),
    toMonday(on('06-29')), on('07-16'), on('08-15'), on('09-18'), on('09-19'), toMonday(on('10-12')), on('11-01'), on('12-08'), on('12-25'),
  ]);
  // The bridges (Ley 20.983 and Ley 20.215): the Monday after a New Year on Sunday, and the day next to the Fiestas Patrias.
  if (weekdayOf(on('01-02')) === 1) days.add(on('01-02'));
  if ([1, 5].includes(weekdayOf(on('09-17')))) days.add(on('09-17'));
  if (weekdayOf(on('09-20')) === 5) days.add(on('09-20'));
  // 31 October (Ley 20.299): a Tuesday goes to the Friday before, a Wednesday to the Friday after.
  const reformation = on('10-31');
  days.add(weekdayOf(reformation) === 2 ? shiftDay(reformation, -4) : weekdayOf(reformation) === 3 ? shiftDay(reformation, 2) : reformation);
  byYear.set(year, days);
  return days;
}

/** A calendar day («YYYY-MM-DD») people work on: neither a weekend nor a holiday. */
export function isBusinessDay(day: string) {
  const weekday = weekdayOf(day);
  return weekday !== 0 && weekday !== 6 && !chileHolidays(Number(day.slice(0, 4))).has(day);
}
/** The day itself when it is a working one, else the next that is. */
export function nextBusinessDay(day: string) {
  let next = day;
  while (!isBusinessDay(next)) next = shiftDay(next, 1);
  return next;
}

const hourInChile = (at: Date) => Number(new Intl.DateTimeFormat('en-US', { timeZone: ADMIN_TIME_ZONE, hourCycle: 'h23', hour: '2-digit' }).format(at));
/** Whether an automatic email may go out at this moment. */
export function isSendingTime(at: Date | number) {
  const date = new Date(at);
  const hour = hourInChile(date);
  return hour >= SEND_FROM_HOUR && hour < SEND_TO_HOUR && isBusinessDay(dayInZone(date));
}
/** The moment itself when an email may go out then, else when the next working day's hours begin. */
export function nextSendingTime(at: Date | number): Date {
  const date = new Date(at);
  if (isSendingTime(date)) return date;
  const today = dayInZone(date);
  const day = nextBusinessDay(hourInChile(date) >= SEND_TO_HOUR ? shiftDay(today, 1) : today);
  return new Date(dayStartInZone(day).getTime() + SEND_FROM_HOUR * 3_600_000);
}

const SHORT_WEEKDAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const SHORT_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** «vie 13 nov», for a day of a schedule. */
export function shortDay(day: string) {
  const date = new Date(`${day}T12:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? day : `${SHORT_WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${SHORT_MONTHS[date.getUTCMonth()]}`;
}
/**
 * When an email approved now goes out, to follow «sale»: «en unos minutos», or, outside those hours, «hoy desde las 8:00»,
 * «mañana desde las 8:00», «el lun 4 ene, desde las 8:00».
 */
export function sendsWhen(now: Date | number = Date.now()) {
  if (isSendingTime(now)) return 'en unos minutos';
  const today = dayInZone(new Date(now));
  const day = dayInZone(nextSendingTime(now));
  return day === today ? `hoy desde las ${SEND_FROM_HOUR}:00` : day === shiftDay(today, 1) ? `mañana desde las ${SEND_FROM_HOUR}:00` : `el ${shortDay(day)}, desde las ${SEND_FROM_HOUR}:00`;
}
