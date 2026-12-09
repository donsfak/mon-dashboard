/**
 * Gmail OAuth Token Generator — loopback flow
 * Reads credentials from .env — never hardcodes secrets.
 *
 * Google blocked the old copy/paste ("urn:ietf:wg:oauth:2.0:oob") flow in 2023.
 * This script starts a one-shot server on 127.0.0.1, Google redirects the browser
 * back to it with the code, and the refresh token is written straight into .env.
 *
 * Usage:
 *   1. Set GMAIL_OAUTH_CLIENT_ID and GMAIL_OAUTH_CLIENT_SECRET in your .env
 *      (OAuth client of type "Desktop app" — loopback redirects work on any port.
 *       For a "Web application" client, add http://127.0.0.1:53682 to its
 *       Authorized redirect URIs in Google Cloud Console.)
 *   2. node scripts/gmail-auth.cjs
 *   3. Open the printed URL, authorize — GMAIL_ACCOUNTS in .env is updated for you
 *   4. docker compose up -d --force-recreate
 */

const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');

const ENV_PATH = path.resolve(__dirname, '../.env');
require('dotenv').config({ path: ENV_PATH });

const CLIENT_ID = process.env.GMAIL_OAUTH_CLIENT_ID;
const CLIENT_SECRET = process.env.GMAIL_OAUTH_CLIENT_SECRET;
const PORT = Number(process.env.GMAIL_AUTH_PORT || 53682);
const REDIRECT_URI = `http://127.0.0.1:${PORT}`;
const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const TIMEOUT_MS = 5 * 60 * 1000;

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('\n❌ Missing credentials in .env');
  console.error('   Set GMAIL_OAUTH_CLIENT_ID and GMAIL_OAUTH_CLIENT_SECRET first.\n');
  process.exit(1);
}

// Wait for Google to redirect the browser back with ?code=… (state guards against CSRF)
const waitForCode = (state) => new Promise((resolve, reject) => {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, REDIRECT_URI);
    if (url.pathname !== '/') { res.writeHead(404).end(); return; }

    const error = url.searchParams.get('error');
    const code = url.searchParams.get('code');
    const ok = !error && code && url.searchParams.get('state') === state;

    res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(ok
      ? '<h2>✅ Autorisation reçue</h2><p>Tu peux fermer cet onglet et revenir au terminal.</p>'
      : `<h2>❌ Échec de l'autorisation</h2><p>${error || 'Réponse invalide'}</p>`);

    clearTimeout(timer);
    server.close();
    ok ? resolve(code) : reject(new Error(error || 'Invalid OAuth response (state mismatch or missing code)'));
  });

  const timer = setTimeout(() => {
    server.close();
    reject(new Error('Timed out after 5 minutes waiting for the browser'));
  }, TIMEOUT_MS);

  server.on('error', (err) => reject(err.code === 'EADDRINUSE'
    ? new Error(`Port ${PORT} is busy — set GMAIL_AUTH_PORT to another port`)
    : err));
  server.listen(PORT, '127.0.0.1');
});

const postForm = async (url, params) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.error || `HTTP ${res.status}`);
  return data;
};

// Replace (or add) the email's entry in GMAIL_ACCOUNTS="email:label:token,…"
const saveToEnv = (email, refreshToken) => {
  const lines = fs.readFileSync(ENV_PATH, 'utf8').split('\n');
  const idx = lines.findIndex((l) => l.startsWith('GMAIL_ACCOUNTS='));
  const entries = idx === -1 ? [] : lines[idx].slice('GMAIL_ACCOUNTS='.length).split(',').filter(Boolean);

  let label = 'Inbox';
  const kept = entries.filter((entry) => {
    const [entryEmail, entryLabel] = entry.split(':');
    if (entryEmail === email) { label = entryLabel || label; return false; }
    return true;
  });
  const value = `GMAIL_ACCOUNTS=${[...kept, `${email}:${label}:${refreshToken}`].join(',')}`;

  if (idx === -1) lines.push(value); else lines[idx] = value;
  fs.writeFileSync(ENV_PATH, lines.join('\n'));
};

async function main() {
  console.log('\n🔐 Gmail OAuth Token Generator');
  console.log('═══════════════════════════════════════════════\n');

  const state = crypto.randomBytes(16).toString('hex');
  const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent', // forces Google to issue a new refresh token
    state
  });

  const codePromise = waitForCode(state);
  console.log('📱 Open this URL in a browser on this machine:\n');
  console.log(`   ${authUrl}\n`);
  console.log(`⏳ Waiting for Google to redirect back to ${REDIRECT_URI} …\n`);

  const code = await codePromise;
  const tokens = await postForm('https://oauth2.googleapis.com/token', {
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    code,
    grant_type: 'authorization_code',
    redirect_uri: REDIRECT_URI
  });
  if (!tokens.refresh_token) {
    throw new Error('Google returned no refresh token — revoke the app at https://myaccount.google.com/permissions and retry');
  }

  // Ask Gmail which account just authorized, so the right .env entry gets updated
  const profileRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
    headers: { Authorization: `Bearer ${tokens.access_token}` }
  });
  const profile = await profileRes.json();
  if (!profileRes.ok) throw new Error(profile.error?.message || `Gmail profile HTTP ${profileRes.status}`);

  saveToEnv(profile.emailAddress, tokens.refresh_token);

  console.log(`✨ Refresh token saved to .env for ${profile.emailAddress}`);
  console.log('   Apply it with: docker compose up -d --force-recreate\n');
}

main().catch((err) => {
  console.error(`\n❌ ${err.message}\n`);
  process.exit(1);
});
