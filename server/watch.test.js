// Veille state file: concurrent writes and unreadable files must never lose data.
// Only the read / saved / summary routes are exercised — nothing here fetches the network.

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
    readArticle: async () => ({ summary: ['Lead'], images: [], text: 'Full article text', markdown: '# Full', truncated: false }),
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

test('article route returns the Markdown; the page is read once for summary and article', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'watch-'));
  await writeFile(path.join(dir, 'watch-state.json'), JSON.stringify({ read: {}, saved: [{ id: 'eeeeeeeeeeeeeeee', title: 'E', url: 'https://example.com/e', themes: [] }] }));
  let reads = 0;
  const app = express();
  watchRoutes(app, {
    dataDir: dir,
    readArticle: async () => { reads++; return { summary: ['Lead'], images: [], text: 'T', markdown: '## Whole article', truncated: false }; },
    aiEnabled: () => false
  });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/watch`;
  try {
    const [article, summary] = await Promise.all([fetch(`${base}/article/eeeeeeeeeeeeeeee`), fetch(`${base}/summary/eeeeeeeeeeeeeeee`)]);
    assert.deepEqual(await article.json(), { markdown: '## Whole article', truncated: false, translated: false });
    assert.deepEqual(await summary.json(), { summary: ['Lead'], images: [] });
    assert.equal(reads, 1);
    assert.equal((await fetch(`${base}/article/ffffffffffffffff`)).status, 404);
  } finally {
    server.close();
  }
});

test('article route translates English articles, reports progress, keeps French ones', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'watch-'));
  const saved = [
    { id: '1111111111111111', title: 'EN', url: 'https://example.com/en', themes: [] },
    { id: '2222222222222222', title: 'FR', url: 'https://example.com/fr', themes: [] },
    { id: '3333333333333333', title: 'KO', url: 'https://example.com/ko', themes: [] },
    { id: '4444444444444444', title: 'Half', url: 'https://example.com/half', themes: [] },
    { id: '5555555555555555', title: 'None', url: 'https://example.com/none', themes: [] },
    { id: '6666666666666666', title: 'Junk', url: 'https://example.com/junk', themes: [] }
  ];
  await writeFile(path.join(dir, 'watch-state.json'), JSON.stringify({ read: {}, saved }));
  const pages = {
    'https://example.com/en': 'The model is fast and the results are good for this use.',
    'https://example.com/fr': 'Le modèle est rapide et les résultats sont bons pour cet usage.',
    'https://example.com/ko': 'This one fails to translate and it is shown in English.',
    'https://example.com/half': 'The model stops halfway through this one, with the rest in English.',
    'https://example.com/none': 'The model is down from the start, and nothing gets translated here.',
    'https://example.com/junk': 'The model answers but every line fails the checks, so this is in English.'
  };
  let release;
  const gate = new Promise((r) => { release = r; });
  const translate = async (markdown, { onProgress }) => {
    if (markdown.startsWith('This one')) throw new Error('unexpected bug');
    if (markdown.includes('halfway')) return { markdown: 'FR partiel', complete: false, translatedLines: 3, totalLines: 8, error: 'timeout' };
    if (markdown.includes('down from the start')) return { markdown, complete: false, translatedLines: 0, totalLines: 8, error: 'ECONNREFUSED' };
    if (markdown.includes('fails the checks')) return { markdown, complete: true, translatedLines: 0, totalLines: 8, error: null };
    onProgress(1, 2);
    await gate;   // hold the translation so the progress can be read
    return { markdown: `FR: ${markdown}`, complete: true, translatedLines: 1, totalLines: 1, error: null };
  };
  const app = express();
  watchRoutes(app, {
    dataDir: dir,
    readArticle: async (url) => ({ summary: [], images: [], text: '', markdown: pages[url], truncated: false }),
    aiEnabled: () => true,
    translate
  });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/watch/article`;
  try {
    const en = fetch(`${base}/1111111111111111`);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(await (await fetch(`${base}/1111111111111111/progress`)).json(), { done: 1, total: 2 });
    release();
    assert.deepEqual(await (await en).json(), { markdown: `FR: ${pages['https://example.com/en']}`, truncated: false, translated: true, lines: { translated: 1, total: 1 } });
    assert.equal((await fetch(`${base}/1111111111111111/progress`)).status, 404);
    assert.deepEqual(await (await fetch(`${base}/2222222222222222`)).json(), { markdown: pages['https://example.com/fr'], truncated: false, translated: false });
    assert.deepEqual(await (await fetch(`${base}/3333333333333333`)).json(), { markdown: pages['https://example.com/ko'], truncated: false, translated: false, incomplete: true });
    // Model failed halfway: what was translated is kept, flagged as partial
    assert.deepEqual(await (await fetch(`${base}/4444444444444444`)).json(), { markdown: 'FR partiel', truncated: false, translated: 'partial', lines: { translated: 3, total: 8 }, incomplete: true });
    // Model down from the start: nothing translated, not presented as a translation
    assert.deepEqual(await (await fetch(`${base}/5555555555555555`)).json(), { markdown: pages['https://example.com/none'], truncated: false, translated: false, lines: { translated: 0, total: 8 }, incomplete: true });
    // The model answered but no line passed the checks: not presented as a translation
    assert.deepEqual(await (await fetch(`${base}/6666666666666666`)).json(), { markdown: pages['https://example.com/junk'], truncated: false, translated: false, lines: { translated: 0, total: 8 } });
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
    readArticle: async (url) => { if (url.endsWith('9999999999999999')) await gate; return { summary: ['L'], images: [], text: 'T', markdown: '', truncated: false }; },
    aiEnabled: () => true,
    summarizeAi: async (input, { priority, key }) => { seen[input.title] = { priority, key }; return { summary: 'S', keyPoints: [], model: 'm' }; },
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

    // The 7777… summary is cached now; once built, the wanted priority is forgotten
    assert.equal((await fetch(`${base}/7777777777777777?prefetch=1`)).status, 200);
  } finally {
    server.close();
  }
});
