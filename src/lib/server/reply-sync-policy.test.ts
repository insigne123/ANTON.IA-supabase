import assert from 'node:assert/strict';
import test from 'node:test';
import { mailboxSweepDue, replySyncDueFilter } from './reply-sync-policy';

test('due filter cools down failed threads without starving healthy ones', () => {
  const filter = replySyncDueFilter(Date.parse('2026-09-23T00:00:00.000Z'));
  assert.match(filter, /reply_sync_attempted_at\.is\.null/);
  assert.ok(filter.includes('reply_sync_attempted_at.lt.2026-09-22T23:55:00.000Z'));
  assert.ok(filter.includes('reply_sync_attempted_at.lt.2026-09-22T00:00:00.000Z'));
  assert.ok(filter.includes('reply_sync_attempted_at.lt.2026-09-22T18:00:00.000Z'));
  assert.ok(filter.includes('reply_sync_attempted_at.lt.2026-09-22T23:00:00.000Z'));
  assert.match(filter, /incomplete_thread/);
  assert.match(filter, /connection_required/);
});

test('a healthy thread is checked again by how alive it is: 5 minutes for a week, 30 up to a month, 3 hours after', () => {
  const filter = replySyncDueFilter(Date.parse('2026-12-04T15:00:00.000Z'));
  assert.ok(filter.includes('and(reply_sync_error.is.null,reply_sync_attempted_at.lt.2026-12-04T14:55:00.000Z,'
    + 'or(sent_at.gte.2026-11-27T15:00:00.000Z,last_follow_up_at.gte.2026-11-27T15:00:00.000Z,replied_at.gte.2026-11-27T15:00:00.000Z))'),
  'sent, followed up or answered in the last 7 days');
  assert.ok(filter.includes('and(reply_sync_error.is.null,reply_sync_attempted_at.lt.2026-12-04T14:30:00.000Z,sent_at.gte.2026-11-04T15:00:00.000Z)'));
  assert.ok(filter.includes('and(reply_sync_error.is.null,reply_sync_attempted_at.lt.2026-12-04T12:00:00.000Z)'));
  assert.ok(!filter.includes('and(reply_sync_error.is.null,reply_sync_attempted_at.lt.2026-12-04T14:55:00.000Z)'), 'no healthy thread of any age every 5 minutes');
});

test('due filter is server-generated grammar with no client input', () => {
  const filter = replySyncDueFilter();
  assert.doesNotMatch(filter, /[;'"\\]/);
  assert.match(filter, /^[\w.,():=-]+$/);
});

test('sweep resumes fresh cursors and restarts stale ones', () => {
  const now = Date.parse('2026-09-23T12:00:00.000Z');
  assert.deepEqual(mailboxSweepDue(null, now), { due: true, reason: 'never_swept' });
  assert.deepEqual(mailboxSweepDue({ page_token: 'abc', window_started_at: new Date(now - 3600000).toISOString() }, now),
    { due: true, reason: 'resume_window' });
  assert.deepEqual(mailboxSweepDue({ page_token: 'abc', window_started_at: new Date(now - 25 * 3600000).toISOString() }, now),
    { due: true, reason: 'stale_cursor_restart' });
  assert.deepEqual(mailboxSweepDue({ last_completed_at: new Date(now - 3600000).toISOString() }, now),
    { due: false, reason: 'cooling_down' });
  assert.deepEqual(mailboxSweepDue({ last_completed_at: new Date(now - 13 * 3600000).toISOString() }, now),
    { due: true, reason: 'window_expired' });
});
