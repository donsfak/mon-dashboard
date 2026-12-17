import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { createTracker, evaluate, heldBy, ntfyMessage, startAlertMonitor } from './alerts.js';

// Everything fine, as the API answers it
const healthy = () => ({
  docker: { status: 200, data: [{ name: 'jellyfin', state: 'running', status: 'Up 2 hours' }, { name: 'sonarr', state: 'running', status: 'Up 2 hours' }] },
  jellyfin: { status: 200, data: [] },
  seerr: { status: 200, data: [] },
  qbittorrent: { status: 200, data: {} },
  gmail: { status: 200, data: [{ email: 'me@example.com', status: 'ok' }] },
  status: { status: 200, data: { tailscale: { active: true, configured: true }, realDebrid: { active: true, configured: true } } },
  resources: { status: 200, data: { disks: [{ path: '/', label: '/', percent: 40, usedGb: 40, totalGb: 100 }] } },
  updates: { status: 200, data: { sonarr: { updateAvailable: false }, jellyfin: { updateAvailable: false } } },
  stack: { status: 200, data: { software: [{ name: 'Sonarr', repo: 'Sonarr/Sonarr', version: '4.0.20', status: 'ok', worst: null, advisories: [] }] } }
});

test('evaluate: nothing to say when everything is fine; unconfigured services are not alerts', () => {
  assert.deepEqual(evaluate(healthy()), []);
  const snap = healthy();
  snap.qbittorrent = { status: 400, data: null };                       // not configured
  snap.status.data.realDebrid = { active: false, configured: false };
  assert.deepEqual(evaluate(snap), []);
});

test('evaluate: the page\'s rules, one alert per problem', () => {
  const snap = healthy();
  snap.docker.data[1] = { name: 'sonarr', state: 'exited', status: 'Exited (1) 3 minutes ago' };
  snap.jellyfin = { status: 502, data: null };
  snap.status.data.tailscale = { active: false, configured: true, reason: 'auth' };
  snap.status.data.realDebrid = { active: false, configured: true, reason: 'unreachable' };
  snap.gmail.data[0].status = 'expired';
  snap.resources.data.disks.push({ path: '/mnt/Data', label: '/mnt/Data', percent: 93, usedGb: 930, totalGb: 1000 });
  snap.updates.data.jellyfin.updateAvailable = true;
  const byId = Object.fromEntries(evaluate(snap).map((a) => [a.id, a]));
  assert.deepEqual(Object.keys(byId).sort(), ['container-sonarr', 'disk-/mnt/Data', 'gmail-me@example.com', 'service-realDebrid',
    'service-tailscale', 'source-jellyfin', 'update-jellyfin']);
  assert.equal(byId['container-sonarr'].detail, 'Exited (1) 3 minutes ago');
  assert.equal(byId['service-tailscale'].title, 'Tailscale : identifiants refusés');
  assert.equal(byId['disk-/mnt/Data'].level, 'warn');
  assert.equal(byId['update-jellyfin'].level, 'info');
});

test('evaluate: no answer at all (status 0) is not "down", the next check decides', () => {
  const snap = healthy();
  snap.jellyfin = { status: 0, data: null };
  snap.docker = { status: 0, data: null };
  assert.deepEqual(evaluate(snap), []);
});

test('tracker: sent after 2 checks in a row, ended after 2 checks without, a blip is ignored', () => {
  const t = createTracker();
  const down = [{ id: 'source-jellyfin', level: 'error', title: 'Jellyfin injoignable' }];
  assert.deepEqual(t.update(down), { raised: [], resolved: [] });          // 1st check: wait
  assert.deepEqual(t.update([]), { raised: [], resolved: [] });            // blip gone: nothing sent
  t.update(down);
  assert.equal(t.update(down).raised.length, 1);                          // 2 in a row: sent
  assert.deepEqual(t.update(down), { raised: [], resolved: [] });          // still down: not again
  assert.deepEqual(t.update([]), { raised: [], resolved: [] });            // 1 check fine: wait
  assert.equal(t.update([]).resolved.length, 1);                          // 2 checks fine: ended
  // Updates: no "ended" message
  const upd = [{ id: 'update-sonarr', level: 'info', title: 'Mise à jour disponible : Sonarr' }];
  t.update(upd); t.update(upd); t.update([]);
  assert.deepEqual(t.update([]).resolved, []);
});

test('ntfy messages: UTF-8 title, priority by level, a quieter message for the end', () => {
  const a = { id: 'x', level: 'error', title: 'Jellyfin injoignable', detail: 'Service arrêté' };
  assert.deepEqual(ntfyMessage('mediahub', a), { topic: 'mediahub', title: 'Jellyfin injoignable', message: 'Service arrêté', priority: 4, tags: ['rotating_light'] });
  assert.deepEqual(ntfyMessage('mediahub', a, true), { topic: 'mediahub', title: 'Rétabli : Jellyfin injoignable', message: 'Le problème a disparu.', priority: 2, tags: ['white_check_mark'] });
});

test('monitor: checks its own API, publishes to ntfy, and a restart sends nothing again', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'alerts-'));
  let snap = healthy();
  snap.docker.data[1] = { name: 'sonarr', state: 'exited', status: 'Exited (137)' };
  const published = [];
  const cookies = [];
  const fetchImpl = async (url, init = {}) => {
    if (url === 'http://ntfy:8080') { published.push(JSON.parse(init.body)); return { ok: true, status: 200 }; }
    cookies.push(init.headers?.cookie);
    const route = url.replace('http://api/api', '');
    const key = { '/docker/containers': 'docker', '/jellyfin/movies': 'jellyfin', '/jellyseer/requests': 'seerr', '/qbittorrent/stats': 'qbittorrent',
      '/gmail/inboxes': 'gmail', '/system/status': 'status', '/system/resources': 'resources', '/services/updates': 'updates', '/watch/stack': 'stack' }[route];
    const { status, data } = snap[key];
    return { ok: status === 200, status, json: async () => data };
  };
  const options = { apiBase: 'http://api/api', cookie: () => 'mh_session=test', ntfyUrl: 'http://ntfy:8080', topic: 'mediahub', dataDir, intervalMs: 3_600_000, fetchImpl };
  const logs = [];
  const quiet = console.log; console.log = (line) => logs.push(line);
  try {
    let monitor = startAlertMonitor(options);
    await monitor.check(); await monitor.check();
    monitor.stop();
    assert.deepEqual(published.map((m) => m.title), ['Conteneur arrêté : sonarr']);
    assert.ok(cookies.every((c) => c === 'mh_session=test'));
    // The first check of each start says so in the logs, once
    assert.equal(logs.filter((l) => l.includes('premier contrôle fait — 1 problème(s) en cours')).length, 1);
    const saved = JSON.parse(await readFile(path.join(dataDir, 'alerts-state.json'), 'utf8'));
    assert.deepEqual(saved.notified.map((a) => a.id), ['container-sonarr']);

    // Restart (redeploy) while sonarr is still down: nothing sent again
    monitor = startAlertMonitor(options);
    await monitor.check(); await monitor.check();
    assert.equal(published.length, 1);
    // sonarr back up: the end is sent after 2 checks
    snap = healthy();
    await monitor.check(); await monitor.check();
    monitor.stop();
    assert.deepEqual(published.map((m) => m.title), ['Conteneur arrêté : sonarr', 'Rétabli : Conteneur arrêté : sonarr']);
  } finally {
    console.log = quiet;
  }
});

test('monitor: without NTFY_URL nothing starts', () => {
  assert.equal(startAlertMonitor({ apiBase: 'x', cookie: () => '', ntfyUrl: '', dataDir: '/tmp' }), null);
});

test('evaluate: an alert when no backup succeeded for 26 h, with the last error', () => {
  const H = 3_600_000;
  const now = 100 * H;
  const snap = healthy();
  snap.backup = { startedAt: now - 30 * H, lastSuccessAt: now - 2 * H, lastError: null };
  assert.deepEqual(evaluate(snap, now), []);                                   // a recent success
  snap.backup = { startedAt: now - 10 * H, lastSuccessAt: null, lastError: null };
  assert.deepEqual(evaluate(snap, now), []);                                   // started 10 h ago: not late yet
  snap.backup = { startedAt: now - 30 * H, lastSuccessAt: now - 27 * H, lastError: 'EPERM: operation not permitted' };
  assert.deepEqual(evaluate(snap, now), [{ id: 'backup', level: 'error', title: 'Sauvegarde de la Veille en échec', detail: 'Dernière erreur : EPERM: operation not permitted' }]);
  snap.backup = null;                                                          // backups off
  assert.deepEqual(evaluate(snap, now), []);
});

test('evaluate: one alert per program with a published flaw, its level from the worst one', () => {
  const snap = healthy();
  const adv = (id, severity, status, fixedIn) => ({ id, severity, status, fixedIn });
  snap.stack.data.software = [
    { name: 'AdGuard Home', repo: 'AdguardTeam/AdGuardHome', version: 'v0.107.71', status: 'affected', worst: 'critical',
      advisories: [adv('a', 'critical', 'affected', 'v0.107.73'), adv('b', 'low', 'affected', 'v0.107.76'), adv('c', 'high', 'not-affected', 'v0.107.70')] },
    { name: 'FlareSolverr', repo: 'FlareSolverr/FlareSolverr', version: 'v3.5.2', status: 'affected', worst: 'medium', advisories: [adv('f', 'medium', 'affected', null)] },
    { name: 'Portainer', repo: 'portainer/portainer', version: null, status: 'unknown', worst: null, advisories: [adv('p', 'critical', 'unknown', '2.45.5')] }
  ];
  assert.deepEqual(evaluate(snap), [
    { id: 'vuln-AdguardTeam/AdGuardHome', level: 'error', title: 'Faille de sécurité : AdGuard Home v0.107.71', detail: '2 avis (pire : critique) — corrigé en v0.107.73, v0.107.76' },
    { id: 'vuln-FlareSolverr/FlareSolverr', level: 'warn', title: 'Faille de sécurité : FlareSolverr v3.5.2', detail: '1 avis (pire : moyenne) — pas encore de correctif' }
  ]);
});

test('a source that does not answer keeps its sent alerts: no false "Rétabli"', () => {
  const t = createTracker();
  const snap = healthy();
  snap.docker.data[1] = { name: 'sonarr', state: 'exited', status: 'Exited (1)' };
  snap.stack.data.software = [{ name: 'AdGuard Home', repo: 'AdguardTeam/AdGuardHome', version: 'v0.107.71', status: 'affected', worst: 'critical',
    advisories: [{ id: 'a', severity: 'critical', status: 'affected', fixedIn: 'v0.107.73' }] }];
  const check = (s) => t.update(evaluate(s), heldBy(s));
  check(snap);
  assert.deepEqual(check(snap).raised.map((a) => a.id).sort(), ['container-sonarr', 'vuln-AdguardTeam/AdGuardHome']);

  // Docker and GitHub stop answering (a redeploy, a rate limit): the alerts vanish from the evaluation
  const outage = healthy();
  outage.docker = { status: 0, data: null };
  outage.stack.data.software = [{ name: 'AdGuard Home', repo: 'AdguardTeam/AdGuardHome', version: 'v0.107.71', status: 'error', worst: null, advisories: [] }];
  for (let i = 0; i < 5; i++) assert.deepEqual(check(outage), { raised: [], resolved: [] });   // held, never "resolved"

  // Back, still broken: nothing sent again either
  assert.deepEqual(check(snap), { raised: [], resolved: [] });
  // Really fixed: the end is sent after 2 checks
  check(healthy());
  assert.deepEqual(check(healthy()).resolved.map((a) => a.id).sort(), ['container-sonarr', 'vuln-AdguardTeam/AdGuardHome']);
});

test('heldBy: which alerts wait for their source', () => {
  const snap = healthy();
  snap.resources = { status: 502, data: null };
  snap.jellyfin = { status: 0, data: null };
  const held = heldBy(snap);
  assert.equal(held('disk-/mnt/Data'), true);
  assert.equal(held('source-jellyfin'), true);       // no answer at all
  assert.equal(held('container-sonarr'), false);     // Docker answered
  assert.equal(held('backup'), false);
});
