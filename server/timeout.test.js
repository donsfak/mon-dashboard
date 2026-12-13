import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { requestTimeout } from './timeout.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const start = async (app) => {
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  return { server, base: `http://127.0.0.1:${server.address().port}` };
};

test('slow handler gets 408, overridden route may run longer', async () => {
  const errors = [];
  const app = express();
  app.use(requestTimeout(200, { '/slow-ok': 1000 }));
  const slow = async (_req, res) => {
    await sleep(500);
    try { res.json({ done: true }); } catch (err) { errors.push(err.code); }
  };
  app.get('/slow', slow);
  app.get('/slow-ok', slow);
  const { server, base } = await start(app);
  try {
    assert.equal((await fetch(`${base}/slow`)).status, 408);
    const ok = await fetch(`${base}/SLOW-OK`);
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { done: true });
    await sleep(400); // let the timed-out /slow handler finish
    assert.deepEqual(errors, ['ERR_HTTP_HEADERS_SENT']); // expected: its answer came too late
  } finally {
    server.close();
  }
});
