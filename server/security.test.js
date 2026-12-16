// Auth middleware tests — run with `npm test` (node:test, no extra dependency).
// The app below is wired like api.js: same-origin check, auth routes, requireAuth,
// then API routes and an SPA fallback.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

const PASSWORD = 'correct horse battery staple';
let base;
let server;

before(async () => {
  process.env.SESSION_SECRET = 'x'.repeat(64);
  const { hashPassword, sameOriginOnly, authRoutes, requireAuth } = await import('./security.js');
  process.env.DASHBOARD_PASSWORD_HASH = hashPassword(PASSWORD);

  const app = express();
  app.use(express.json());
  app.use(sameOriginOnly);
  authRoutes(app);
  app.use(requireAuth);
  app.get('/api/secret', (_req, res) => res.json({ secret: true }));
  app.post('/api/secret', (_req, res) => res.json({ secret: true }));
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.use((req, res, next) => (req.method === 'GET' && !req.path.startsWith('/api/') ? res.send('index') : next()));
  app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

const login = async () => {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD })
  });
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie').split(';')[0];
};

test('protected route needs a session', async () => {
  assert.equal((await fetch(`${base}/api/secret`)).status, 401);
});

test('no path variant reaches a protected route without a session', async () => {
  const variants = [
    '/API/secret', '/Api/secret', '/api/SECRET', '/aPi/sEcReT',
    '/api/secret/', '/API/secret/', '//api/secret', '/api//secret',
    '/%61pi/secret', '/%41PI/secret', '/api/%73ecret', '/api/secret?x=1'
  ];
  for (const path of variants) {
    for (const method of ['GET', 'POST']) {
      const res = await fetch(`${base}${path}`, { method });
      const body = await res.text();
      assert.ok(!body.includes('secret'), `${method} ${path} leaked data (HTTP ${res.status})`);
    }
  }
});

test('public endpoints stay reachable without a session', async () => {
  assert.equal((await fetch(`${base}/api/health`)).status, 200);
  assert.equal((await fetch(`${base}/API/health`)).status, 200);
  assert.equal((await fetch(`${base}/`)).status, 200);
});

test('a valid session opens protected routes', async () => {
  const cookie = await login();
  const res = await fetch(`${base}/API/secret`, { headers: { Cookie: cookie } });
  assert.equal(res.status, 200);
});

test('a malformed session cookie is refused, not a server error', async () => {
  const res = await fetch(`${base}/api/secret`, { headers: { Cookie: 'mh_session=%E0%A4%A' } });
  assert.equal(res.status, 401);
});

test('a forged session cookie is refused', async () => {
  const res = await fetch(`${base}/api/secret`, { headers: { Cookie: `mh_session=${Date.now() + 1e9}.forged` } });
  assert.equal(res.status, 401);
});

test('a malformed password hash never verifies, whatever the password', async () => {
  const { hashPassword, verifyPassword, parsePasswordHash } = await import('./security.js');
  const good = hashPassword(PASSWORD);
  assert.ok(parsePasswordHash(good));
  assert.equal(verifyPassword(PASSWORD, good), true);
  const [scheme, salt, hash] = good.split(':');
  const damaged = {
    'hash part with characters outside base64url': `${scheme}:${salt}:!!!!`,   // decoded to 0 bytes: accepted any password before
    'one-character hash part': `${scheme}:${salt}:A`,                           // same
    'truncated hash part': `${scheme}:${salt}:${hash.slice(0, 40)}`,
    'empty hash part': `${scheme}:${salt}:`,
    'short salt': `${scheme}:${salt.slice(0, 8)}:${hash}`,
    'extra field': `${good}:x`,
    'other scheme': `bcrypt:${salt}:${hash}`,
    'empty': ''
  };
  for (const [name, stored] of Object.entries(damaged)) {
    assert.equal(parsePasswordHash(stored), null, name);
    assert.equal(verifyPassword('anything', stored), false, name);
    assert.equal(verifyPassword(PASSWORD, stored), false, name);
  }
});

test('with a malformed hash configured, the API stays locked', async () => {
  const { authRoutes, requireAuth } = await import('./security.js');
  const saved = process.env.DASHBOARD_PASSWORD_HASH;
  process.env.DASHBOARD_PASSWORD_HASH = `${saved.split(':').slice(0, 2).join(':')}:!!!!`;
  const app = express();
  app.use(express.json());
  authRoutes(app);
  app.use(requireAuth);
  app.get('/api/secret', (_req, res) => res.json({ secret: true }));
  const locked = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  process.env.DASHBOARD_PASSWORD_HASH = saved;
  const url = `http://127.0.0.1:${locked.address().port}`;
  try {
    const res = await fetch(`${url}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'anything' })
    });
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('set-cookie'), null);
    assert.equal((await fetch(`${url}/api/secret`)).status, 401);
  } finally {
    locked.close();
  }
});
