/**
 * Spotify OAuth Token Generator — loopback flow
 * Reads credentials from .env — never hardcodes secrets.
 *
 * Usage:
 *   1. Create an app at https://developer.spotify.com/dashboard (Web API),
 *      with Redirect URI exactly: http://127.0.0.1:53683/callback
 *   2. Put its Client ID / Secret in .env: SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET
 *   3. node scripts/spotify-auth.cjs → open the URL on this machine, accept
 *      → SPOTIFY_REFRESH_TOKEN is written into .env
 *   4. docker compose up -d --force-recreate
 */

const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');

const ENV_PATH = path.resolve(__dirname, '../.env');
require('dotenv').config({ path: ENV_PATH });

const CLIENT_ID = process.env.SPOTIFY_CLIENT_ID;
const CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET;
const PORT = 53683;
const REDIRECT_URI = `http://127.0.0.1:${PORT}/callback`;
// Read what's playing + recent history, and control playback (Premium)
const SCOPES = [
  'user-read-currently-playing',
  'user-read-playback-state',
  'user-read-recently-played',
  'user-modify-playback-state'
].join(' ');
const TIMEOUT_MS = 5 * 60 * 1000;

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('\n❌ Missing credentials in .env');
  console.error('   Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET first (developer.spotify.com/dashboard).\n');
  process.exit(1);
}

// Wait for Spotify to redirect the browser back with ?code=… (state guards against CSRF)
const waitForCode = (state) => new Promise((resolve, reject) => {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, REDIRECT_URI);
    if (url.pathname !== '/callback') { res.writeHead(404).end(); return; }

    const error = url.searchParams.get('error');
    const code = url.searchParams.get('code');
    const ok = !error && code && url.searchParams.get('state') === state;

    res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(ok
      ? '<h2>✅ Spotify connecté</h2><p>Tu peux fermer cet onglet et revenir au terminal.</p>'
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
    ? new Error(`Port ${PORT} is busy — close whatever uses it and retry`)
    : err));
  server.listen(PORT, '127.0.0.1');
});

const setEnvVar = (key, value) => {
  const lines = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8').split('\n') : [];
  const idx = lines.findIndex((l) => l.startsWith(`${key}=`));
  if (idx === -1) lines.push(`${key}=${value}`); else lines[idx] = `${key}=${value}`;
  fs.writeFileSync(ENV_PATH, lines.join('\n'));
};

async function main() {
  console.log('\n🎵 Spotify OAuth Token Generator');
  console.log('═══════════════════════════════════════════════\n');

  const state = crypto.randomBytes(16).toString('hex');
  const authUrl = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    scope: SCOPES,
    state
  });

  const codePromise = waitForCode(state);
  console.log('📱 Open this URL in a browser on this machine:\n');
  console.log(`   ${authUrl}\n`);
  console.log(`⏳ Waiting for Spotify to redirect back to ${REDIRECT_URI} …\n`);

  const code = await codePromise;
  const basic = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
  const tokenRes = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI })
  });
  const tokens = await tokenRes.json();
  if (!tokenRes.ok || !tokens.refresh_token) {
    throw new Error(tokens.error_description || tokens.error || `HTTP ${tokenRes.status}`);
  }

  const meRes = await fetch('https://api.spotify.com/v1/me', { headers: { Authorization: `Bearer ${tokens.access_token}` } });
  const me = await meRes.json().catch(() => ({}));

  setEnvVar('SPOTIFY_REFRESH_TOKEN', tokens.refresh_token);

  console.log(`✨ Refresh token saved to .env for ${me.display_name || me.id || 'your account'}${me.product ? ` (${me.product})` : ''}`);
  if (me.product && me.product !== 'premium') {
    console.log('   ℹ️  Playback controls need Spotify Premium — now playing and history still work.');
  }
  console.log('   Apply it with: docker compose up -d --force-recreate\n');
}

main().catch((err) => {
  console.error(`\n❌ ${err.message}\n`);
  process.exit(1);
});
