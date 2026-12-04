import assert from 'node:assert/strict';
import test from 'node:test';
import { dailyEnqueueDue } from './workspace-jobs';

test('the day\'s opportunity work is queued every 10 minutes, not every minute', () => {
  const at = (time: string) => dailyEnqueueDue(new Date(`2026-12-04T${time}Z`));
  assert.deepEqual(['11:00:04', '11:01:03', '11:09:59', '11:10:02', '11:20:30', '11:55:00'].map(at), [true, false, false, true, true, false]);
});
