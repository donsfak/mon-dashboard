// Alerts pushed to the phone (ntfy). The server checks its own API every minute — the same data
// the page shows — and applies the page's rules (src/data/derive.ts, buildAlerts): stopped
// containers, unreachable services or refused keys, full disks, available updates — plus
// problems only told on the phone (late backup, published flaws, low memory).
//
// An alert is sent once it shows in 2 checks in a row, and its end once it has been gone for 2
// checks: a slow answer or a restart that lasts seconds doesn't buzz the phone (low memory: 5
// checks, it comes and goes with the programs in use). Alerts already sent are kept on disk, so
// a redeploy doesn't send them again.
//
// When the Internet connection itself is down (DNS or link: frequent on this Wi-Fi), the
// alerts of online services (Gmail, Real-Debrid, Tailscale) are held — neither sent nor ended —
// until it has been back for 5 minutes; the local ones go on. A long outage is told once, when
// the connection is back (the phone can't be reached before).

import path from 'path';
import { readFile, writeFile, rename } from 'fs/promises';
import { compareVersions, parseVersion } from './stack-security.js';

const CONFIRM_CHECKS = 2;
const MEMORY_CONFIRM_CHECKS = 5;
const confirmChecks = (id) => (id === 'memory' ? MEMORY_CONFIRM_CHECKS : CONFIRM_CHECKS);
const DISK_FULL_PERCENT = 90;
// Both at once: a full swap alone may only hold old, unused pages while nothing is slow.
// Measured shortly after an AI summary timed out: memory at 82 %, swap at 91 to 96 %
const MEMORY_LOW_PERCENT = 80;
const SWAP_LOW_PERCENT = 90;
// Backups run daily: none for longer than this means they fail (or never ran since the start)
const BACKUP_LATE_MS = 26 * 60 * 60 * 1000;

// Sources whose route answers 400 when not configured (ignored) and anything else but 200 when
// down. Tailscale and Real-Debrid come from /system/status, which already waits 3 min.
const SOURCES = [
  ['docker', 'Docker'],
  ['jellyfin', 'Jellyfin'],
  ['seerr', 'Seerr'],
  ['qbittorrent', 'qBittorrent'],
  ['gmail', 'Gmail']
];

const UPDATE_NAMES = { sonarr: 'Sonarr', radarr: 'Radarr', prowlarr: 'Prowlarr', jellyfin: 'Jellyfin' };
const SEVERITY_FR = { critical: 'critique', high: 'élevée', medium: 'moyenne', low: 'faible' };

// Where to update to: the version that fixes all the flaws at once, the highest of their fixes
// (">= 1.6.4-beta.2" is read 1.6.4-beta.2), not the list of every fix (File Browser: 15).
export function fixSummary(affected) {
  const fixes = affected
    .map((a) => String(a.fixedIn ?? '').split(',')[0].replace(/^\s*>=\s*/, '').trim())
    .map((raw) => ({ raw, v: parseVersion(raw) }))
    .filter((f) => f.v);
  if (!fixes.length) return 'pas encore de correctif';
  const target = fixes.reduce((a, b) => (compareVersions(b.v, a.v) > 0 ? b : a));
  const version = `${target.raw}${target.v.pre ? ' (pré-version)' : ''}`;
  const open = affected.length - fixes.length;
  const done = `corrigé${fixes.length > 1 ? 's' : ''} en ${version}`;
  return open ? `${fixes.length} ${done}, ${open} sans correctif` : done;
}

// snapshot: { <source>: { status, data } } for docker, jellyfin, seerr, qbittorrent, gmail,
// status, resources, updates (status 0 = no answer), and backup: { startedAt, lastSuccessAt,
// lastError } when backups are on. Returns [{ id, level, title, detail }].
export function evaluate(snap, now = Date.now()) {
  const alerts = [];
  const add = (id, level, title, detail) => alerts.push({ id, level, title, detail });

  for (const [key, label] of SOURCES) {
    const { status } = snap[key] ?? {};
    if (status && status !== 200 && status !== 400) add(`source-${key}`, 'error', `${label} injoignable`, 'Service arrêté ou clé API refusée.');
  }

  for (const [key, label] of [['tailscale', 'Tailscale'], ['realDebrid', 'Real-Debrid']]) {
    const s = snap.status?.data?.[key];
    if (!s?.configured || s.active) continue;
    if (s.reason === 'auth') add(`service-${key}`, 'error', `${label} : identifiants refusés`, 'Clé ou client OAuth à renouveler dans .env.');
    else add(`service-${key}`, 'error', `${label} injoignable`, 'Aucune réponse depuis plus de 3 minutes.');
  }

  for (const inbox of snap.gmail?.data ?? []) {
    if (inbox.status === 'expired') add(`gmail-${inbox.email}`, 'warn', `Gmail déconnecté : ${inbox.email}`, 'Jeton expiré — relancer scripts/gmail-auth.cjs.');
    else if (inbox.status === 'unreachable') add(`gmail-${inbox.email}`, 'warn', 'Gmail injoignable', 'Aucune réponse de Google depuis plus de 30 minutes.');
  }

  // One alert per container, so each one's stop and restart is told apart
  for (const c of snap.docker?.status === 200 ? snap.docker.data ?? [] : []) {
    if (c.state !== 'running') add(`container-${c.name}`, 'warn', `Conteneur arrêté : ${c.name}`, c.status || c.state);
  }

  for (const disk of snap.resources?.data?.disks ?? []) {
    if (disk.percent >= DISK_FULL_PERCENT) {
      add(`disk-${disk.path}`, 'warn', `Disque ${disk.label} plein à ${disk.percent} %`, `${disk.usedGb} / ${disk.totalGb} Go utilisés`);
    }
  }

  const { ram, swap } = snap.resources?.data ?? {};
  if (ram?.percent >= MEMORY_LOW_PERCENT && swap?.percent >= SWAP_LOW_PERCENT) {
    add('memory', 'warn', 'Mémoire du serveur presque pleine',
      `Mémoire à ${ram.percent} %, swap à ${swap.percent} % : ferme les programmes inutiles, les résumés IA peuvent échouer.`);
  }

  const backup = snap.backup;
  if (backup && now - (backup.lastSuccessAt ?? backup.startedAt) > BACKUP_LATE_MS) {
    add('backup', 'error', 'Sauvegarde de la Veille en échec',
      backup.lastError ? `Dernière erreur : ${backup.lastError}` : 'Aucune sauvegarde réussie depuis plus de 26 h.');
  }

  // A running program with a published security flaw (Veille, "Me concerne")
  for (const s of snap.stack?.data?.software ?? []) {
    if (s.status !== 'affected') continue;
    const affected = s.advisories.filter((a) => a.status === 'affected');
    add(`vuln-${s.repo}`, ['critical', 'high'].includes(s.worst) ? 'error' : 'warn',
      `Faille de sécurité : ${s.name} ${s.version}`,
      `${affected.length} avis (pire : ${SEVERITY_FR[s.worst] ?? s.worst}) — ${fixSummary(affected)}`);
  }

  for (const [key, u] of Object.entries(snap.updates?.data ?? {})) {
    if (u?.updateAvailable === true) add(`update-${key}`, 'info', `Mise à jour disponible : ${UPDATE_NAMES[key] ?? key}`, 'Une nouvelle version est publiée.');
  }
  return alerts;
}

// Alerts whose source didn't answer this check: their state is unknown, not over. Without this,
// a sent alert would look gone and "Rétabli" would be sent while nothing was fixed (Docker or
// GitHub not answering for 2 minutes, after a redeploy for instance).
export function heldBy(snap) {
  const down = (key) => snap[key]?.status !== 200;
  const failedRepos = new Set((snap.stack?.data?.software ?? []).filter((s) => s.status === 'error').map((s) => s.repo));
  return (id) => {
    if (id.startsWith('container-')) return down('docker');
    if (id.startsWith('disk-') || id === 'memory') return down('resources');
    if (id.startsWith('gmail-')) return down('gmail');
    if (id.startsWith('service-')) return down('status');
    if (id.startsWith('update-')) return down('updates');
    if (id.startsWith('vuln-')) return down('stack') || failedRepos.has(id.slice('vuln-'.length));
    if (id.startsWith('source-')) return (snap[id.slice('source-'.length)]?.status ?? 0) === 0;   // no answer at all
    return false;
  };
}

// Turns successive evaluations into notifications: { raised: [alert], resolved: [alert] }.
// notified: ids already sent (loaded from disk). Info alerts (updates) aren't followed by an
// "end" message: an update installed isn't news.
export function createTracker(notified = new Map()) {
  const seen = new Map();      // id → checks in a row it was present
  const missing = new Map();   // id → checks in a row it was absent, while notified
  return {
    notified,
    update(alerts, isHeld = () => false) {
      const raised = [];
      const resolved = [];
      const present = new Set(alerts.map((a) => a.id));
      for (const a of alerts) {
        seen.set(a.id, (seen.get(a.id) ?? 0) + 1);
        missing.delete(a.id);
        if (!notified.has(a.id) && seen.get(a.id) >= confirmChecks(a.id)) {
          notified.set(a.id, a);
          raised.push(a);
        }
      }
      for (const id of [...seen.keys()]) if (!present.has(id)) seen.delete(id);
      for (const [id, a] of [...notified]) {
        if (present.has(id) || isHeld(id)) continue;
        missing.set(id, (missing.get(id) ?? 0) + 1);
        if (missing.get(id) >= confirmChecks(id)) {
          notified.delete(id);
          missing.delete(id);
          if (a.level !== 'info') resolved.push(a);
        }
      }
      return { raised, resolved };
    }
  };
}

// ── Internet ─────────────────────────────────────────────────────────────────

// Alerts that an Internet outage alone raises
export const needsInternet = (id) => id === 'source-gmail' || id.startsWith('gmail-') || id === 'service-tailscale' || id === 'service-realDebrid';

// Up when any of these answers, whatever the status: the name was resolved and the server
// reached. Three providers, so one of them failing isn't an outage.
const PROBES = ['http://connectivitycheck.gstatic.com/generate_204', 'https://cloudflare.com/cdn-cgi/trace', 'http://detectportal.firefox.com/success.txt'];
export const probeInternet = (fetchImpl = fetch) => Promise.any(PROBES.map(async (url) => {
  const r = await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
  await r.body?.cancel();
  return true;
})).catch(() => false);

const HOLD_AFTER_OUTAGE_MS = 5 * 60 * 1000;   // online services take a while to answer again
const LONG_OUTAGE_MS = 10 * 60 * 1000;        // told on the phone when back

// Successive probe results → whether online alerts are held, and the outage that just ended
export function createInternetWatch(now = Date.now) {
  let downSince = null;     // current outage
  let lastDownAt = null;    // last probe that failed
  return {
    record(up) {
      const t = now();
      if (!up) {
        downSince ??= t;
        lastDownAt = t;
        return null;
      }
      if (downSince === null) return null;
      const ended = { from: downSince, to: t };
      downSince = null;
      return ended;
    },
    holding: () => lastDownAt !== null && (downSince !== null || now() - lastDownAt < HOLD_AFTER_OUTAGE_MS),
    down: () => downSince !== null
  };
}

const hhmm = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: process.env.TZ || 'Africa/Abidjan' });
export const outageMessage = (topic, { from, to }) => ({
  topic,
  title: 'Connexion Internet rétablie',
  message: `Coupée environ ${Math.round((to - from) / 60_000)} min (de ${hhmm(from)} à ${hhmm(to)}). Les alertes des services en ligne étaient en pause.`,
  priority: 2,
  tags: ['globe_with_meridians']
});

// ── ntfy ─────────────────────────────────────────────────────────────────────

const PRIORITY = { error: 4, warn: 3, info: 2 };
const TAGS = { error: ['rotating_light'], warn: ['warning'], info: ['package'] };

// JSON publishing: UTF-8 titles (é, à…) can't go in HTTP headers
export const ntfyMessage = (topic, alert, resolved = false) => (resolved
  ? { topic, title: `Rétabli : ${alert.title}`, message: 'Le problème a disparu.', priority: 2, tags: ['white_check_mark'] }
  : { topic, title: alert.title, message: alert.detail || alert.title, priority: PRIORITY[alert.level] ?? 3, tags: TAGS[alert.level] ?? [] });

// ── Monitor ──────────────────────────────────────────────────────────────────

const ROUTES = {
  docker: '/docker/containers',
  jellyfin: '/jellyfin/movies',
  seerr: '/jellyseer/requests',
  qbittorrent: '/qbittorrent/stats',
  gmail: '/gmail/inboxes',
  status: '/system/status',
  resources: '/system/resources',
  updates: '/services/updates',
  stack: '/watch/stack'
};

export function startAlertMonitor({
  apiBase,                              // e.g. http://127.0.0.1:3000/api
  cookie,                               // () => a session cookie for the server's own API
  ntfyUrl = process.env.NTFY_URL,
  topic = process.env.NTFY_TOPIC || 'mediahub',
  dataDir,
  intervalMs = 60_000,
  backupStatus = () => null,            // () => status of server/backup.js, null when off
  fetchImpl = fetch,
  internetUp = () => probeInternet(fetchImpl),
  now = Date.now
}) {
  if (!ntfyUrl) return null;
  const stateFile = path.join(dataDir, 'alerts-state.json');
  let tracker = null;
  const internet = createInternetWatch(now);

  const load = async () => {
    try {
      const { notified = [] } = JSON.parse(await readFile(stateFile, 'utf8'));
      return new Map(notified.map((a) => [a.id, a]));
    } catch { return new Map(); }   // first run, or unreadable: worst case, alerts are sent again
  };
  const save = async () => {
    const tmp = `${stateFile}.tmp`;
    await writeFile(tmp, JSON.stringify({ notified: [...tracker.notified.values()] }));
    await rename(tmp, stateFile);
  };

  const snapshot = async () => {
    const headers = { cookie: cookie() };
    const entries = await Promise.all(Object.entries(ROUTES).map(async ([key, route]) => {
      try {
        const r = await fetchImpl(`${apiBase}${route}`, { headers, signal: AbortSignal.timeout(30_000) });
        return [key, { status: r.status, data: r.ok ? await r.json() : null }];
      } catch {
        return [key, { status: 0, data: null }];   // no answer: not enough to call a service down
      }
    }));
    return { ...Object.fromEntries(entries), backup: backupStatus() };
  };

  const publish = (message) => fetchImpl(ntfyUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(10_000)
  }).then((r) => { if (!r.ok) throw new Error(`ntfy HTTP ${r.status}`); });

  let checked = false;
  const check = async () => {
    tracker ??= createTracker(await load());
    const [snap, up] = await Promise.all([snapshot(), internetUp()]);
    const wasDown = internet.down();
    const outage = internet.record(up);
    if (!up && !wasDown) console.warn('🌐 Internet coupé — alertes des services en ligne en pause');
    if (outage) console.log(`🌐 Internet rétabli après ${Math.max(1, Math.round((outage.to - outage.from) / 60_000))} min`);
    const holding = internet.holding();
    const held = heldBy(snap);
    // While the connection is down or just back, online services' alerts are neither raised nor ended
    const current = evaluate(snap).filter((a) => !(holding && needsInternet(a.id)));
    const { raised, resolved } = tracker.update(current, (id) => (holding && needsInternet(id)) || held(id));
    // Once per start, so the logs show the checks run even when there is nothing to send
    if (!checked) {
      checked = true;
      console.log(`🔔 Alertes : premier contrôle fait — ${current.length ? `${current.length} problème(s) en cours` : 'aucun problème'}`);
    }
    if (outage && outage.to - outage.from >= LONG_OUTAGE_MS) {
      await publish(outageMessage(topic, outage)).catch((err) => console.warn(`⚠️  Fin de coupure Internet non envoyée — ${err.message}`));
    }
    if (!raised.length && !resolved.length) return;
    for (const [alert, isEnd] of [...raised.map((a) => [a, false]), ...resolved.map((a) => [a, true])]) {
      try {
        await publish(ntfyMessage(topic, alert, isEnd));
        console.log(`🔔 Alerte ${isEnd ? 'terminée' : 'envoyée'} : ${alert.title}`);
      } catch (err) {
        // Not sent: forget it so the next check tries again
        if (!isEnd) tracker.notified.delete(alert.id);
        console.warn(`⚠️  Alerte non envoyée (${alert.title}) — ${err.message}`);
      }
    }
    await save().catch((err) => console.error(`❌ Alertes : sauvegarde de l'état — ${err.message}`));
  };

  const run = () => check().catch((err) => console.error(`❌ Alertes : contrôle — ${err.message}`));
  const timer = setInterval(run, intervalMs);
  timer.unref();
  // First check once the server and its caches have warmed up
  setTimeout(run, Math.min(intervalMs, 60_000)).unref();
  console.log(`🔔 Alertes : envoyées à ntfy (canal « ${topic} »), contrôle toutes les ${Math.round(intervalMs / 1000)} s`);
  return { check, stop: () => clearInterval(timer) };
}
