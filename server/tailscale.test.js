import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTailscaleAuth, tailscaleConfigured, tailscaleTailnet, TailscaleAuthError } from './tailscale.js';

const ENV = ['TAILSCALE_OAUTH_CLIENT_ID', 'TAILSCALE_OAUTH_CLIENT_SECRET', 'TAILSCALE_API_KEY', 'TAILSCALE_TAILNET'];
beforeEach(() => { for (const k of ENV) delete process.env[k]; });

// Answers like Tailscale's token endpoint and records the requests
const fakeTokenEndpoint = (answers) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: Object.fromEntries(new URLSearchParams(init.body)) });
    const { status = 200, body } = answers.shift();
    return { ok: status === 200, status, json: async () => body };
  };
  return { calls, fetchImpl };
};

test('OAuth client: one token for the hour, shared by concurrent requests, renewed before it lapses', async () => {
  process.env.TAILSCALE_OAUTH_CLIENT_ID = 'client-id';
  process.env.TAILSCALE_OAUTH_CLIENT_SECRET = 'client-secret';
  process.env.TAILSCALE_API_KEY = 'tskey-api-ignored';   // the OAuth client wins
  let clock = 0;
  const { calls, fetchImpl } = fakeTokenEndpoint([
    { body: { access_token: 'token-1', token_type: 'Bearer', expires_in: 3600 } },
    { body: { access_token: 'token-2', token_type: 'Bearer', expires_in: 3600 } }
  ]);
  const auth = createTailscaleAuth({ fetchImpl, now: () => clock });

  const headers = await Promise.all([auth.header(), auth.header(), auth.header()]);
  assert.deepEqual(headers, ['Bearer token-1', 'Bearer token-1', 'Bearer token-1']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.tailscale.com/api/v2/oauth/token');
  assert.deepEqual(calls[0].body, { client_id: 'client-id', client_secret: 'client-secret', grant_type: 'client_credentials' });

  clock = 50 * 60 * 1000;   // 50 min: still valid
  assert.equal(await auth.header(), 'Bearer token-1');
  clock = 56 * 60 * 1000;   // within 5 min of the end: renewed
  assert.equal(await auth.header(), 'Bearer token-2');
  assert.equal(calls.length, 2);
});

test('OAuth client refused: a TailscaleAuthError, and the next call asks again', async () => {
  process.env.TAILSCALE_OAUTH_CLIENT_ID = 'client-id';
  process.env.TAILSCALE_OAUTH_CLIENT_SECRET = 'wrong';
  const { calls, fetchImpl } = fakeTokenEndpoint([
    { status: 401, body: { message: 'invalid client' } },
    { body: { access_token: 'token-ok', expires_in: 3600 } }
  ]);
  const auth = createTailscaleAuth({ fetchImpl });
  await assert.rejects(auth.header(), TailscaleAuthError);
  assert.equal(await auth.header(), 'Bearer token-ok');
  assert.equal(calls.length, 2);
});

test('invalidate() drops the token: a revoked one is replaced on the next call', async () => {
  process.env.TAILSCALE_OAUTH_CLIENT_ID = 'client-id';
  process.env.TAILSCALE_OAUTH_CLIENT_SECRET = 'client-secret';
  const { fetchImpl } = fakeTokenEndpoint([
    { body: { access_token: 'token-1', expires_in: 3600 } },
    { body: { access_token: 'token-2', expires_in: 3600 } }
  ]);
  const auth = createTailscaleAuth({ fetchImpl });
  assert.equal(await auth.header(), 'Bearer token-1');
  auth.invalidate();
  assert.equal(await auth.header(), 'Bearer token-2');
});

test('API key alone: Basic auth as before; tailnet "-" only with an OAuth client', async () => {
  process.env.TAILSCALE_API_KEY = 'tskey-api-abc';
  const auth = createTailscaleAuth({ fetchImpl: () => { throw new Error('no token request with an API key'); } });
  assert.equal(await auth.header(), `Basic ${Buffer.from('tskey-api-abc:').toString('base64')}`);
  assert.equal(tailscaleTailnet(), null);
  assert.equal(tailscaleConfigured(), false);   // an API key needs its tailnet
  process.env.TAILSCALE_TAILNET = 'me@example.com';
  assert.equal(tailscaleConfigured(), true);

  delete process.env.TAILSCALE_API_KEY;
  delete process.env.TAILSCALE_TAILNET;
  process.env.TAILSCALE_OAUTH_CLIENT_ID = 'id';
  process.env.TAILSCALE_OAUTH_CLIENT_SECRET = 'secret';
  assert.equal(tailscaleTailnet(), '-');
  assert.equal(tailscaleConfigured(), true);
});
