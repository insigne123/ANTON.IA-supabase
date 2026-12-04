import assert from 'node:assert/strict';
import test from 'node:test';
import { eachConcurrently } from './each-concurrently';

test('every item runs once, at most so many at a time, and one that fails stops nobody else', async () => {
  let running = 0, most = 0;
  const done: number[] = [];
  await eachConcurrently([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4, async (item) => {
    running++; most = Math.max(most, running);
    await new Promise(resolve => setTimeout(resolve, 5 + (item % 3)));
    running--;
    if (item === 3) throw new Error('mailbox refused');
    done.push(item);
  });
  assert.equal(most, 4);
  assert.deepEqual(done.sort((a, b) => a - b), [1, 2, 4, 5, 6, 7, 8, 9, 10], 'the other lanes take what the failed one left');
  let calls = 0;
  await eachConcurrently([], 4, async () => { calls++; });
  await eachConcurrently(['a', 'b'], 8, async () => { calls++; });
  assert.equal(calls, 2);
});
