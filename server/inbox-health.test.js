import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInboxHealth } from './inbox-health.js';

const MIN = 60 * 1000;

test('a restart during a blip is not "no answer for 30 minutes": counted from the first failure', () => {
  let clock = 0;
  const health = createInboxHealth(() => clock);
  assert.deepEqual(health.failed('me@x'), { count: 0, status: 'ok', stale: true });   // just started, Google slow
  clock += 29 * MIN;
  assert.equal(health.failed('me@x').status, 'ok');
  clock += MIN;
  assert.deepEqual(health.failed('me@x'), { count: 0, status: 'unreachable' });        // 30 min of failures
});

test('after a success: the last count is served for 30 min, then unreachable; a success resets it', () => {
  let clock = 0;
  const health = createInboxHealth(() => clock);
  assert.deepEqual(health.ok('me@x', 4), { count: 4, status: 'ok' });
  clock += 10 * MIN;
  assert.deepEqual(health.failed('me@x'), { count: 4, status: 'ok', stale: true });
  clock += 20 * MIN;
  assert.deepEqual(health.failed('me@x'), { count: 4, status: 'unreachable' });        // 30 min after the success
  health.ok('me@x', 5);
  clock += MIN;
  assert.deepEqual(health.failed('me@x'), { count: 5, status: 'ok', stale: true });
  // Each inbox on its own
  assert.deepEqual(health.failed('other@x'), { count: 0, status: 'ok', stale: true });
});
