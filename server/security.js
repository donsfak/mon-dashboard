// Network allowlist, password authentication and signed session cookies.
// No external dependencies: everything relies on node:crypto.

import crypto from 'crypto';
import net from 'net';
import { rateLimit } from 'express-rate-limit';

// ── Network allowlist ────────────────────────────────────────────────────────
// Docker publishes ports past ufw, so the app filters source IPs itself.
// Defaults: Tailscale (CGNAT range), loopback, and Docker bridges — the latter is
// how requests to localhost:3000 on the host itself arrive.
const DEFAULT_NETWORKS = '100.64.0.0/10,127.0.0.0/8,172.16.0.0/12';

const ipv4ToInt = (ip) => ip.split('.').reduce((acc, octet) => (acc << 8) + Number(octet), 0) >>> 0;

const parseCidr = (cidr) => {
  const [base, bits = '32'] = cidr.trim().split('/');
  if (net.isIPv4(base) === false) throw new Error(`ALLOWED_NETWORKS: invalid IPv4 network "${cidr}"`);
  const prefix = Number(bits);
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return { network: ipv4ToInt(base) & mask, mask };
};

export function ipAllowlist(spec = process.env.ALLOWED_NETWORKS || DEFAULT_NETWORKS) {
  if (spec.trim() === '*') {
    console.warn('⚠️  ALLOWED_NETWORKS=* — the dashboard accepts connections from any network');
    return (_req, _res, next) => next();
  }
  const networks = spec.split(',').filter(Boolean).map(parseCidr);

  const isAllowed = (rawIp) => {
    const ip = (rawIp || '').replace(/^::ffff:/, '');
    if (ip === '::1') return true;
    if (!net.isIPv4(ip)) return false;
    const n = ipv4ToInt(ip);
    return networks.some(({ network, mask }) => (n & mask) === network);
  };

  return (req, res, next) => {
    if (isAllowed(req.socket.remoteAddress)) return next();
    console.warn(`🚫 Blocked ${req.socket.remoteAddress} → ${req.method} ${req.path}`);
    res.status(403).type('text/plain').send('Forbidden');
  };
}

// ── Passwords (scrypt) ───────────────────────────────────────────────────────
// Stored as "scrypt:<salt>:<hash>" in base64url — no "$", which Docker Compose
// would try to interpolate inside .env values.
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const SALT_BYTES = 16;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

export function hashPassword(password) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, SCRYPT);
  return `scrypt:${salt.toString('base64url')}:${hash.toString('base64url')}`;
}

// { salt, hash } of a stored hash, or null when it isn't exactly what hashPassword writes.
// A damaged value (typo in .env, truncated paste) must never verify: a hash part that decodes
// to 0 bytes would compare two empty buffers and accept any password.
export function parsePasswordHash(stored) {
  const parts = (stored || '').split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt' || !BASE64URL.test(parts[1]) || !BASE64URL.test(parts[2])) return null;
  const salt = Buffer.from(parts[1], 'base64url');
  const hash = Buffer.from(parts[2], 'base64url');
  return salt.length === SALT_BYTES && hash.length === SCRYPT.keylen ? { salt, hash } : null;
}

export function verifyPassword(password, stored) {
  const parsed = parsePasswordHash(stored);
  if (!parsed) return false;
  const actual = crypto.scryptSync(String(password), parsed.salt, SCRYPT.keylen, SCRYPT);
  return crypto.timingSafeEqual(actual, parsed.hash);
}

// ── Sessions: stateless "<expiry>.<hmac>" cookie ─────────────────────────────
const COOKIE = 'mh_session';
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

const sessionSecret = (() => {
  if (process.env.SESSION_SECRET?.length >= 32) return process.env.SESSION_SECRET;
  console.warn('⚠️  SESSION_SECRET missing or too short — using a random one; sessions reset on every restart');
  return crypto.randomBytes(32).toString('hex');
})();

const sign = (value) => crypto.createHmac('sha256', sessionSecret).update(value).digest('base64url');

const createSession = () => {
  const expires = String(Date.now() + TTL_MS);
  return `${expires}.${sign(expires)}`;
};

// For the server's own background checks (push alerts) calling its API over loopback. Never
// sent to a browser: it lives as long as a normal session and is made fresh for each check.
export const internalSessionCookie = () => `${COOKIE}=${createSession()}`;

const isValidSession = (token) => {
  const [expires, mac] = (token || '').split('.');
  if (!expires || !mac) return false;
  const expected = Buffer.from(sign(expires));
  const given = Buffer.from(mac);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected) && Number(expires) > Date.now();
};

const readCookie = (req, name) => {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k !== name) continue;
    try { return decodeURIComponent(v.join('=')); } catch { return null; } // malformed %-escape
  }
  return null;
};

const cookieAttributes = (req, maxAgeMs) =>
  `Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(maxAgeMs / 1000)}${req.secure ? '; Secure' : ''}`;

// ── Routes + middleware ──────────────────────────────────────────────────────

// Reject cross-site state-changing requests (defence in depth on top of SameSite=Strict)
export function sameOriginOnly(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const origin = req.headers.origin;
  let originHost = null;
  try { originHost = origin ? new URL(origin).host : null; } catch { /* "null" or malformed */ }
  if (origin && originHost !== req.headers.host) {
    console.warn(`🚫 Cross-origin ${req.method} ${req.path} from ${origin}`);
    return res.status(403).json({ error: 'Cross-origin request refused' });
  }
  next();
}

export function authRoutes(app) {
  // A damaged hash counts as no hash at all: the API stays locked rather than open
  const configured = process.env.DASHBOARD_PASSWORD_HASH;
  const passwordHash = parsePasswordHash(configured) ? configured : null;
  if (!configured) {
    console.error('❌ DASHBOARD_PASSWORD_HASH is not set — run `node scripts/set-password.cjs`. The API stays locked.');
  } else if (!passwordHash) {
    console.error('❌ DASHBOARD_PASSWORD_HASH is malformed — run `node scripts/set-password.cjs` again. The API stays locked.');
  }

  // 5 failed attempts per 15 min per IP; successful logins don't count
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many login attempts, try again later.' }
  });

  app.post('/api/auth/login', loginLimiter, (req, res) => {
    if (!passwordHash) return res.status(503).json({ error: 'Password not configured on the server' });
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password || password.length > 256 || !verifyPassword(password, passwordHash)) {
      console.warn(`🔐 Failed login from ${req.socket.remoteAddress}`);
      return res.status(401).json({ error: 'Invalid password' });
    }
    res.setHeader('Set-Cookie', `${COOKIE}=${createSession()}; ${cookieAttributes(req, TTL_MS)}`);
    res.json({ authenticated: true });
  });

  app.post('/api/auth/logout', (req, res) => {
    res.setHeader('Set-Cookie', `${COOKIE}=; ${cookieAttributes(req, 0)}`);
    res.json({ authenticated: false });
  });

  app.get('/api/auth/session', (req, res) => {
    if (isValidSession(readCookie(req, COOKIE))) return res.json({ authenticated: true });
    res.status(401).json({ authenticated: false, configured: Boolean(passwordHash) });
  });
}

// Every /api route except health and the auth endpoints requires a valid session
const PUBLIC_API = new Set(['/api/health', '/api/auth/login', '/api/auth/logout', '/api/auth/session']);

export function requireAuth(req, res, next) {
  // Express routing ignores case (/API/weather reaches /api/weather): compare the same way
  const p = req.path.toLowerCase();
  if (!p.startsWith('/api/') || PUBLIC_API.has(p)) return next();
  if (isValidSession(readCookie(req, COOKIE))) return next();
  res.status(401).json({ error: 'Authentication required' });
}
