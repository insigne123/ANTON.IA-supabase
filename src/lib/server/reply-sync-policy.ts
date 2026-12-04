/** Mailbox sweep windows (stage 6.3). A window resumes while its cursor is
 * fresh; a stale cursor restarts instead of trusting an old mailbox position.
 * Completed windows repeat at most every 12h to bound provider egress. */
export const SWEEP_RESUME_STALE_MS = 24 * 60 * 60 * 1000;
export const SWEEP_REPEAT_MS = 12 * 60 * 60 * 1000;
export const SWEEP_WINDOW_DAYS = 30;
export const SWEEP_PAGE_BUDGET = 2;
export const SWEEP_MATCH_BUDGET = 5;
/** Messages from somebody else at a contacted company that one sweep page reads in full. What a page does not reach is still
 * unrecorded, so the next window finds it again. */
export const SWEEP_COLLEAGUE_BUDGET = 5;

export type MailboxSweepState = {
  page_token?: string | null;
  window_started_at?: string | null;
  last_completed_at?: string | null;
  window_days?: number | null;
} | null | undefined;

export function mailboxSweepDue(state: MailboxSweepState, now = Date.now()): { due: boolean; reason: string } {
  const startedMs = state?.window_started_at ? Date.parse(state.window_started_at) : NaN;
  if (state?.page_token) {
    if (!Number.isFinite(startedMs) || now - startedMs > SWEEP_RESUME_STALE_MS) return { due: true, reason: 'stale_cursor_restart' };
    return { due: true, reason: 'resume_window' };
  }
  const completedMs = state?.last_completed_at ? Date.parse(state.last_completed_at) : NaN;
  if (!Number.isFinite(completedMs)) return { due: true, reason: 'never_swept' };
  if (now - completedMs > SWEEP_REPEAT_MS) return { due: true, reason: 'window_expired' };
  return { due: false, reason: 'cooling_down' };
}

/** Apply before LIMIT so cooling-down contacts never starve healthy threads.
 * Server-generated timestamps only; no client input enters PostgREST grammar. */
export function replySyncDueFilter(now = Date.now()) {
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  // A healthy thread is checked again by how alive it is (4 Dec 2026): every 5 minutes while it was sent, followed up or
  // answered in the last 7 days; every 30 minutes up to 30 days after it was sent; every 3 hours after that. Every thread was
  // checked every 5 minutes, about 3,000 mailbox reads an hour for 1,000 threads, most of them weeks old and silent.
  const days = (count: number) => ago(count * 1440);
  return [
    'reply_sync_attempted_at.is.null',
    `and(reply_sync_error.is.null,reply_sync_attempted_at.lt.${ago(5)},or(sent_at.gte.${days(7)},last_follow_up_at.gte.${days(7)},replied_at.gte.${days(7)}))`,
    `and(reply_sync_error.is.null,reply_sync_attempted_at.lt.${ago(30)},sent_at.gte.${days(30)})`,
    `and(reply_sync_error.is.null,reply_sync_attempted_at.lt.${ago(180)})`,
    `and(reply_sync_error.eq.incomplete_thread,reply_sync_attempted_at.lt.${ago(1440)})`,
    `and(reply_sync_error.eq.connection_required,reply_sync_attempted_at.lt.${ago(360)})`,
    `and(reply_sync_error.not.is.null,reply_sync_error.not.in.(incomplete_thread,connection_required),reply_sync_attempted_at.lt.${ago(60)})`,
  ].join(',');
}
