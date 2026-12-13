// Veille state file: concurrent writes and unreadable files must never lose data.
// Only the read / saved routes are exercised — nothing here fetches the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import express from 'express';
import { isUnstable, watchRoutes } from './watch.js';

const ids = (n) => Array.from({ length: n }, (_, i) => i.toString(16).padStart(16, '0'));

const start = async (dataDir) => {
  const app = express();
  app.use(express.json());
  watchRoutes(app, { dataDir });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const markRead = (id) => fetch(`${base}/api/watch/read`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [id] })
  });
  return { server, markRead };
};

test('concurrent writes all succeed and all land in the file', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'watch-'));
  const { server, markRead } = await start(dir);
  try {
    const statuses = (await Promise.all(ids(20).map(markRead))).map((r) => r.status);
    assert.deepEqual(statuses, Array(20).fill(200));
    const state = JSON.parse(await readFile(path.join(dir, 'watch-state.json'), 'utf8'));
    assert.deepEqual(Object.keys(state.read).sort(), ids(20));
  } finally {
    server.close();
  }
});

test('existing state is kept when a write arrives right after start', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'watch-'));
  const saved = [{ id: 'aaaaaaaaaaaaaaaa', title: 'kept', url: 'https://example.com' }];
  await writeFile(path.join(dir, 'watch-state.json'), JSON.stringify({ read: {}, saved }));
  const { server, markRead } = await start(dir);
  try {
    assert.equal((await markRead(ids(1)[0])).status, 200);
    const state = JSON.parse(await readFile(path.join(dir, 'watch-state.json'), 'utf8'));
    assert.deepEqual(state.saved, saved);
  } finally {
    server.close();
  }
});

test('an unreadable state file is set aside, not overwritten', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'watch-'));
  await writeFile(path.join(dir, 'watch-state.json'), '{"saved": [ truncated');
  const { server, markRead } = await start(dir);
  try {
    assert.equal((await markRead(ids(1)[0])).status, 200);
    const files = await readdir(dir);
    const aside = files.find((f) => f.startsWith('watch-state.json.corrupt-'));
    assert.ok(aside, `corrupt file kept aside (found: ${files.join(', ')})`);
    assert.equal(await readFile(path.join(dir, aside), 'utf8'), '{"saved": [ truncated');
    JSON.parse(await readFile(path.join(dir, 'watch-state.json'), 'utf8')); // new file is valid
  } finally {
    server.close();
  }
});

test('pre-release markers are matched as words only', () => {
  const unstable = ['v19.0.0-rc.1', 'v7.0.0-beta.2', 'docker-v28.1.0-rc1', '2.0.0a1 Alpha 1', 'v6.0.0-next.3',
    '1.150.0-insider', 'v20.0.0-nightly20260101', '19.0.0-canary-abc', 'v3.0.0-pre', 'Preview 2', 'v5.0.0-dev'];
  const stable = ['v19.1.0', '1.150.0', 'March 2026 (version 1.99)', 'React DevTools 6.1', 'v5.2.1 Express',
    'Compression fixes', 'v2.0.0 Prettier', 'Source release 3.13.1', 'PyTorch 2.15.0 Release'];
  for (const tag of unstable) assert.equal(isUnstable({ tag_name: tag }), true, tag);
  for (const name of stable) assert.equal(isUnstable({ tag_name: 'v1.0.0', name }), false, name);
});
