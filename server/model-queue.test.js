import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createModelQueue, PRIORITY } from './model-queue.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('one call at a time, in arrival order', async () => {
  const queue = createModelQueue();
  const log = [];
  let running = 0;
  const job = (name, ms) => async () => {
    running++;
    assert.equal(running, 1, `${name} started while another call was running`);
    log.push(`start ${name}`);
    await sleep(ms);
    running--;
    return name;
  };
  const results = await Promise.all([queue(job('A', 30)), queue(job('B', 10)), queue(job('C', 10))]);
  assert.deepEqual(results, ['A', 'B', 'C']);
  assert.deepEqual(log, ['start A', 'start B', 'start C']);
});

test('interactive calls go before queued background ones, never preempting the running call', async () => {
  const queue = createModelQueue();
  const order = [];
  const job = (name) => async () => { order.push(name); await sleep(10); };
  const all = [
    queue(job('line 1')),                                            // starts at once
    queue(job('line 2')),
    queue(job('line 3')),
    queue(job('summary'), { priority: PRIORITY.interactive }),       // arrives last, served next
  ];
  await Promise.all(all);
  assert.deepEqual(order, ['line 1', 'summary', 'line 2', 'line 3']);
});

test('a failing call rejects its caller and does not block the queue', async () => {
  const queue = createModelQueue();
  const failing = queue(async () => { throw new Error('model down'); });
  const sync = queue(() => { throw new Error('sync throw'); });
  const next = queue(async () => 'ok');
  await assert.rejects(failing, /model down/);
  await assert.rejects(sync, /sync throw/);
  assert.equal(await next, 'ok');
  await sleep(0);   // the queue frees itself right after resolving its caller
  assert.equal(queue.size(), 0);
});

test('a queued call only starts its clock when it runs', async () => {
  const queue = createModelQueue();
  const started = Date.now();
  queue(() => sleep(80));   // the model is busy for 80 ms
  const waitedBeforeStart = await queue(async () => Date.now() - started);
  assert.ok(waitedBeforeStart >= 75, `started after ${waitedBeforeStart} ms`);
});

test('promote raises a waiting call: a prefetch someone now asks for goes first', async () => {
  const queue = createModelQueue();
  const order = [];
  const job = (name) => async () => { order.push(name); await sleep(10); };
  const all = [
    queue(job('line 1')),
    queue(job('line 2')),
    queue(job('prefetched summary'), { key: 'summary:abc' }),
  ];
  assert.equal(queue.promote('summary:abc', PRIORITY.interactive), 1);
  assert.equal(queue.promote('summary:other', PRIORITY.interactive), 0);
  await Promise.all(all);
  assert.deepEqual(order, ['line 1', 'prefetched summary', 'line 2']);
});
