/**
 * Set (or change) the dashboard password.
 *
 * Prompts for a password without echoing it, stores only its scrypt hash in
 * DASHBOARD_PASSWORD_HASH and rotates SESSION_SECRET — which also signs out
 * every existing session.
 *
 * Usage:
 *   node scripts/set-password.cjs
 *   docker compose up -d --force-recreate
 */

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const readline = require('readline');

const ENV_PATH = path.resolve(__dirname, '../.env');
const MIN_LENGTH = 12;
// Keep in sync with server/security.js
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

// readline prompt that doesn't echo what is typed
const askHidden = (prompt) => new Promise((resolve) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  // On backspace or resize, readline redraws prompt + input in one string: write the prompt alone
  rl._writeToOutput = (s) => { if (s.includes(prompt)) rl.output.write(prompt); };
  rl.question(prompt, (answer) => {
    rl.close();
    process.stdout.write('\n');
    resolve(answer);
  });
});

const hashPassword = (password) => {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, SCRYPT);
  // base64url and ":" only — "$" would be interpolated by Docker Compose
  return `scrypt:${salt.toString('base64url')}:${hash.toString('base64url')}`;
};

const setEnvVars = (vars) => {
  const lines = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8').split('\n') : [];
  for (const [key, value] of Object.entries(vars)) {
    const idx = lines.findIndex((l) => l.startsWith(`${key}=`));
    if (idx === -1) lines.push(`${key}=${value}`); else lines[idx] = `${key}=${value}`;
  }
  fs.writeFileSync(ENV_PATH, lines.join('\n'));
};

async function main() {
  console.log('\n🔐 MEDIAHUB — mot de passe du dashboard');
  console.log('═══════════════════════════════════════════════\n');

  const password = await askHidden(`Nouveau mot de passe (${MIN_LENGTH} caractères min.) : `);
  if (password.length < MIN_LENGTH) throw new Error(`Trop court : ${MIN_LENGTH} caractères minimum`);
  const confirm = await askHidden('Confirme le mot de passe : ');
  if (confirm !== password) throw new Error('Les deux saisies ne correspondent pas');

  setEnvVars({
    DASHBOARD_PASSWORD_HASH: hashPassword(password),
    SESSION_SECRET: crypto.randomBytes(32).toString('hex')
  });

  console.log('\n✨ Mot de passe enregistré dans .env (hash scrypt uniquement)');
  console.log('   Toutes les sessions existantes sont révoquées.');
  console.log('   Applique-le avec : docker compose up -d --force-recreate\n');
}

main().catch((err) => {
  console.error(`\n❌ ${err.message}\n`);
  process.exit(1);
});
