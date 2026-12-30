import test from 'node:test';
import assert from 'node:assert/strict';
import { chileHolidays, isBusinessDay, isSendingTime, nextBusinessDay, nextSendingTime, sendsWhen } from './send-calendar';

test('the holidays of a year in Chile come from the law, with the ones that move', () => {
  assert.deepEqual([...chileHolidays(2026)].sort(), ['2026-01-01', '2026-04-03', '2026-04-04', '2026-05-01', '2026-05-21', '2026-06-21', '2026-06-29', '2026-07-16',
    '2026-08-15', '2026-09-18', '2026-09-19', '2026-10-12', '2026-10-31', '2026-11-01', '2026-12-08', '2026-12-25']);
  assert.deepEqual([...chileHolidays(2027)].sort(), ['2027-01-01', '2027-03-26', '2027-03-27', '2027-05-01', '2027-05-21', '2027-06-21', '2027-06-28', '2027-07-16',
    '2027-08-15', '2027-09-17', '2027-09-18', '2027-09-19', '2027-10-11', '2027-10-31', '2027-11-01', '2027-12-08', '2027-12-25']);
  assert.ok(chileHolidays(2023).has('2023-01-02'), 'the Monday after a New Year on Sunday');
  assert.ok(chileHolidays(2023).has('2023-10-27') && !chileHolidays(2023).has('2023-10-31'), '31 October on a Tuesday goes to the Friday before');
  assert.ok(chileHolidays(2018).has('2018-11-02'), 'and on a Wednesday to the Friday after');
  assert.ok(chileHolidays(2024).has('2024-06-20') && chileHolidays(2024).has('2024-09-20'), 'the solstice of a leap year and the Friday after the Fiestas Patrias');
});

test('an automatic email goes out on working days from 8:00 to 20:00 in Chile, and the rest waits for the next one', () => {
  assert.deepEqual(['2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04'].map(isBusinessDay), [true, false, false, false, true]);
  assert.equal(nextBusinessDay('2027-01-01'), '2027-01-04');
  assert.equal(nextBusinessDay('2026-12-31'), '2026-12-31');
  assert.deepEqual(['2026-12-30T10:59:00Z', '2026-12-30T11:00:00Z', '2026-12-30T22:59:00Z', '2026-12-30T23:00:00Z'].map(at => isSendingTime(new Date(at))),
    [false, true, true, false], '7:59, 8:00, 19:59 and 20:00 in summer');
  assert.deepEqual(['2026-07-15T11:59:00Z', '2026-07-15T12:00:00Z'].map(at => isSendingTime(new Date(at))), [false, true], 'and 8:00 in winter');
  const next = (at: string) => nextSendingTime(new Date(at)).toISOString();
  assert.equal(next('2026-12-30T15:30:00Z'), '2026-12-30T15:30:00.000Z', 'within the hours, at once');
  assert.equal(next('2026-12-30T05:00:00Z'), '2026-12-30T11:00:00.000Z', 'before eight, that same morning');
  assert.equal(next('2026-12-31T23:30:00Z'), '2027-01-04T11:00:00.000Z', 'the evening before New Year, on Monday');
  assert.equal(next('2026-09-05T15:00:00Z'), '2026-09-07T11:00:00.000Z', 'over the weekend the clock changes');
});

test('the notice says when an email approved now goes out', () => {
  assert.equal(sendsWhen(new Date('2026-12-30T15:30:00Z')), 'en unos minutos');
  assert.equal(sendsWhen(new Date('2026-12-30T10:00:00Z')), 'hoy desde las 8:00');
  assert.equal(sendsWhen(new Date('2026-12-30T23:30:00Z')), 'mañana desde las 8:00');
  assert.equal(sendsWhen(new Date('2027-01-01T15:00:00Z')), 'el lun 4 ene, desde las 8:00');
});
