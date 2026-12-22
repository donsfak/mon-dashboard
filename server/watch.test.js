// Veille state file: concurrent writes and unreadable files must never lose data.
// Only the read / saved / summary routes are exercised — nothing here fetches the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import express from 'express';
import { isWebUrl, watchRoutes } from './watch.js';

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

test('the former "Ma stack" releases are dropped from the state file on the next save', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'watch-'));
  const saved = [{ id: 'bbbbbbbbbbbbbbbb', title: 'kept', url: 'https://example.com', themes: [] }];
  await writeFile(path.join(dir, 'watch-state.json'), JSON.stringify({ read: {}, saved, releases: { items: [{ name: 'React' }], fetchedAt: 1 } }));
  const { server, markRead } = await start(dir);
  try {
    assert.equal((await markRead(ids(1)[0])).status, 200);
    const state = JSON.parse(await readFile(path.join(dir, 'watch-state.json'), 'utf8'));
    assert.deepEqual(Object.keys(state).sort(), ['read', 'saved']);
    assert.deepEqual(state.saved, saved);
  } finally {
    server.close();
  }
});

test('summary route: reads the item URL server-side, caches the result', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'watch-'));
  const saved = [{ id: 'aaaaaaaaaaaaaaaa', title: 'Saved', url: 'https://example.com/a', themes: [] }];
  await writeFile(path.join(dir, 'watch-state.json'), JSON.stringify({ read: {}, saved }));
  const calls = [];
  const summarize = async (url) => { calls.push(url); return { summary: ['Text'], images: [] }; };
  const app = express();
  watchRoutes(app, { dataDir: dir, readArticle: summarize });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/watch/summary`;
  try {
    assert.equal((await fetch(`${base}/not-an-id`)).status, 400);
    assert.equal((await fetch(`${base}/bbbbbbbbbbbbbbbb`)).status, 404);
    const [a, b] = await Promise.all([fetch(`${base}/aaaaaaaaaaaaaaaa`), fetch(`${base}/aaaaaaaaaaaaaaaa`)]);
    assert.deepEqual(await a.json(), { summary: ['Text'], images: [] });
    assert.equal(b.status, 200);
    assert.deepEqual(calls, ['https://example.com/a']);
  } finally {
    server.close();
  }
});

test('summary route: unreadable page → 502', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'watch-'));
  await writeFile(path.join(dir, 'watch-state.json'), JSON.stringify({ read: {}, saved: [{ id: 'cccccccccccccccc', url: 'https://example.com/c', themes: [] }] }));
  const app = express();
  watchRoutes(app, { dataDir: dir, readArticle: async () => { throw new Error('HTTP 403'); } });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api/watch/summary/cccccccccccccccc`)).status, 502);
  } finally {
    server.close();
  }
});

const startWithAi = async (summarizeAi) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'watch-'));
  const saved = [{ id: 'dddddddddddddddd', title: 'Saved', url: 'https://example.com/d', themes: [] }];
  await writeFile(path.join(dir, 'watch-state.json'), JSON.stringify({ read: {}, saved }));
  const app = express();
  watchRoutes(app, {
    dataDir: dir,
    readArticle: async () => ({ summary: ['Lead'], images: [], text: 'Full article text' }),
    summarizeAi,
    aiEnabled: () => true
  });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  return { server, url: `http://127.0.0.1:${server.address().port}/api/watch/summary/dddddddddddddddd` };
};

test('summary route adds the AI summary, never the full text', async () => {
  const seen = [];
  const { server, url } = await startWithAi(async (input) => { seen.push(input); return { summary: 'Résumé', keyPoints: ['A'], model: 'm' }; });
  try {
    const body = await (await fetch(url)).json();
    assert.deepEqual(body, { summary: ['Lead'], images: [], ai: { summary: 'Résumé', keyPoints: ['A'], model: 'm' } });
    assert.deepEqual(seen, [{ title: 'Saved', url: 'https://example.com/d', text: 'Full article text' }]);
  } finally {
    server.close();
  }
});

test('summary route keeps the extract when the AI call fails', async () => {
  const { server, url } = await startWithAi(async () => { throw new Error('API down'); });
  try {
    const res = await fetch(url);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { summary: ['Lead'], images: [] });
  } finally {
    server.close();
  }
});

test('summary priority: prefetch waits its turn, a click goes first and promotes a queued prefetch', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'watch-'));
  const saved = ['7777777777777777', '8888888888888888', '9999999999999999'].map((id) => ({ id, title: id, url: `https://example.com/${id}`, themes: [] }));
  await writeFile(path.join(dir, 'watch-state.json'), JSON.stringify({ read: {}, saved }));
  let release;
  const gate = new Promise((r) => { release = r; });
  const seen = {};
  const promoted = [];
  const app = express();
  watchRoutes(app, {
    dataDir: dir,
    // Reading the 3rd page is slow: a click arrives while it is being read
    readArticle: async (url) => { if (url.endsWith('9999999999999999')) await gate; return { summary: ['L'], images: [], text: 'T' }; },
    aiEnabled: () => true,
    // The priority is read when the model is asked (a long article asks several times)
    summarizeAi: async (input, { priority, key }) => { seen[input.title] = { priority: priority(), key }; return { summary: 'S', keyPoints: [], model: 'm' }; },
    promoteAi: (key) => { promoted.push(key); }
  });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/watch/summary`;
  try {
    await fetch(`${base}/7777777777777777?prefetch=1`);
    await fetch(`${base}/8888888888888888`);
    assert.deepEqual(seen['7777777777777777'], { priority: 0, key: 'summary:7777777777777777' });   // background
    assert.deepEqual(seen['8888888888888888'], { priority: 1, key: 'summary:8888888888888888' });   // interactive
    assert.deepEqual(promoted, ['summary:8888888888888888']);

    // Prefetch starts reading the page; the user clicks meanwhile: the summary goes in as interactive
    const prefetch = fetch(`${base}/9999999999999999?prefetch=1`);
    await new Promise((r) => setTimeout(r, 30));
    const click = fetch(`${base}/9999999999999999`);
    await new Promise((r) => setTimeout(r, 30));
    release();
    await Promise.all([prefetch, click]);
    assert.equal(seen['9999999999999999'].priority, 1);
    assert.deepEqual(promoted.at(-1), 'summary:9999999999999999');   // and promoted if already queued

    // A click served from the cache still answers normally
    assert.equal((await fetch(`${base}/8888888888888888`)).status, 200);
  } finally {
    server.close();
  }
});

test('only web pages are kept as item links', () => {
  for (const url of ['https://example.com/a', 'http://example.com', 'HTTPS://Example.com/x']) assert.equal(isWebUrl(url), true, url);
  // A feed or an API could send these: shown as links and fetched for summaries otherwise
  for (const url of ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,<script>', 'file:///etc/passwd',
    'ftp://example.com', '//example.com', 'https:// spaced', '', null, undefined]) assert.equal(isWebUrl(url), false, String(url));
});

test('items naming an installed program are tagged; without Docker the Veille still answers, untagged', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'watch-'));
  const fake = (id, title, excerpt) => ({ id, url: `https://example.com/${id}`, title, excerpt, source: 'Test', sourceId: 'test', kind: 'article', themes: [], featured: true, publishedAt: '2026-12-17T08:00:00.000Z' });
  const sources = [{ id: 'test', label: 'Test', ttl: 60 * 60 * 1000, fetch: async () => [
    fake('a000000000000001', 'Jellyfin 12.2 is out', ''),
    fake('a000000000000002', 'A new database', 'Faster than the rest')
  ] }];
  await writeFile(path.join(dir, 'watch-state.json'), JSON.stringify({ read: {}, saved: [fake('b000000000000001', 'Saved one', 'Ollama tips')] }));
  let docker = true;
  const matchSoftware = async () => {
    if (!docker) throw new Error('Docker unreachable');
    return (text) => ['Jellyfin', 'Ollama'].filter((n) => text.toLowerCase().includes(n.toLowerCase()));
  };
  const app = express();
  app.use(express.json());
  watchRoutes(app, { dataDir: dir, sources, matchSoftware });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const get = async () => (await fetch(`http://127.0.0.1:${server.address().port}/api/watch`)).json();
  const quiet = console.warn; console.warn = () => {};
  try {
    const data = await get();
    assert.deepEqual(data.items.map((i) => [i.title, i.concerns]), [['Jellyfin 12.2 is out', ['Jellyfin']], ['A new database', undefined]]);
    assert.deepEqual(data.saved[0].concerns, ['Ollama']);                 // excerpt counts, saved items too
    docker = false;
    const without = await get();
    assert.equal(without.items.length, 2);
    assert.ok(without.items.every((i) => !i.concerns));
  } finally {
    console.warn = quiet;
    server.close();
  }
});

// ── "Envoyer vers Obsidian" written by the server ─────────────────────────────
const startVault = async (vaultDir) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'watch-'));
  const item = { id: 'bbbbbbbbbbbbbbbb', title: 'Un article: très / important?', url: 'https://example.com/a' };
  await writeFile(path.join(dataDir, 'watch-state.json'), JSON.stringify({ read: {}, saved: [item] }));
  const app = express();
  app.use(express.json());
  watchRoutes(app, { dataDir, vaultDir });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const send = (body) => fetch(`http://127.0.0.1:${server.address().port}/api/watch/obsidian`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  return { server, send, item };
};

test('the server writes the note into the section folder, never overwriting', async () => {
  const vault = await mkdtemp(path.join(os.tmpdir(), 'vault-'));
  const { server, send, item } = await startVault(vault);
  try {
    const first = await send({ id: item.id, section: 'Data & IA', content: '# Note' });
    assert.equal(first.status, 200);
    const { file } = await first.json();
    const date = new Date().toISOString().slice(0, 10);
    assert.equal(file, `Data & IA/${date} Un article très important.md`);
    assert.equal(await readFile(path.join(vault, file), 'utf8'), '# Note');
    const second = await (await send({ id: item.id, section: 'Data & IA', content: '# Autre' })).json();
    assert.equal(second.file, `Data & IA/${date} Un article très important 1.md`);
    assert.equal(await readFile(path.join(vault, file), 'utf8'), '# Note');
    assert.equal((await readdir(path.join(vault, 'Data & IA'))).length, 2);
  } finally {
    server.close();
  }
});

test('unknown sections, items or empty notes are refused', async () => {
  const vault = await mkdtemp(path.join(os.tmpdir(), 'vault-'));
  const { server, send, item } = await startVault(vault);
  try {
    assert.equal((await send({ id: item.id, section: '../../etc', content: 'x' })).status, 400);
    assert.equal((await send({ id: item.id, section: 'Data & IA', content: '' })).status, 400);
    assert.equal((await send({ id: 'cccccccccccccccc', section: 'Data & IA', content: 'x' })).status, 404);
    assert.deepEqual(await readdir(vault), []);
  } finally {
    server.close();
  }
});

test('without a mounted vault the page falls back to the obsidian:// link', async () => {
  const { server, send, item } = await startVault(null);
  try {
    assert.equal((await send({ id: item.id, section: 'Data & IA', content: '# Note' })).status, 503);
  } finally {
    server.close();
  }
});
