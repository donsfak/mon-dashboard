import { test } from 'node:test';
import assert from 'node:assert/strict';
import { affects, assess, branchOf, compareVersions, concerns, createStackSecurity, inventory, parseRange, parseVersion, softwareMentioned } from './stack-security.js';

const v = (s) => parseVersion(s);
const cmp = (a, b) => Math.sign(compareVersions(v(a), v(b)));

test('versions as the containers label them, packaging suffixes dropped', () => {
  assert.deepEqual(v('v1.6.2-ls366'), { main: [1, 6, 2], pre: null });
  assert.deepEqual(v('4.0.20.3014-ls325'), { main: [4, 0, 20, 3014], pre: null });
  assert.deepEqual(v('5.1.4-r2-ls439'), { main: [5, 1, 4], pre: null });
  assert.deepEqual(v('v0.107.71'), { main: [0, 107, 71], pre: null });
  assert.deepEqual(v('1.6.4-beta.1'), { main: [1, 6, 4], pre: ['beta', 1] });
  assert.deepEqual(v('2.1.0-stable'), { main: [2, 1, 0], pre: null });
  assert.deepEqual(v('v2.1.0-stable-slim'), { main: [2, 1, 0], pre: null });
  assert.deepEqual(v('1.4.3-beta'), { main: [1, 4, 3], pre: ['beta'] });
  for (const notAVersion of ['main', 'nightly', 'latest', '', null, '24.04 LTS']) assert.equal(v(notAVersion), null, String(notAVersion));
});

test('version order: numeric, missing segments are 0, a pre-release comes before its release', () => {
  assert.equal(cmp('4.0.20.3014', '4.0.17.2950'), 1);
  assert.equal(cmp('0.107.71', '0.107.73'), -1);
  assert.equal(cmp('12.1', '12.0'), 1);
  assert.equal(cmp('2.45.5', '2.45.5.0'), 0);
  assert.equal(cmp('1.6.2', '1.6.4-beta.1'), -1);
  assert.equal(cmp('1.6.4-beta.1', '1.6.4-beta.2'), -1);
  assert.equal(cmp('1.6.4-beta.2', '1.6.4'), -1);
  assert.equal(cmp('1.6.4-alpha.3', '1.6.4-beta.1'), -1);
});

test('ranges as GitHub advisories write them', () => {
  assert.deepEqual(parseRange('>= 2.21.4, < 2.45.5').map((c) => c.op), ['>=', '<']);
  assert.deepEqual(parseRange('<12.0').map((c) => c.op), ['<']);
  assert.deepEqual(parseRange('v0.107.72').map((c) => c.op), ['=']);
  assert.equal(parseRange('all versions'), null);
  assert.equal(parseRange(null), null);
});

// Real advisories of December 2026 against the versions this server ran
test('affected or not, on the real cases', () => {
  const cases = [
    ['FlareSolverr 3.5.2, "<= 3.5.2", no fix yet', 'v3.5.2', { vulnerable_version_range: '<= 3.5.2', patched_versions: null }, 'affected'],
    ['AdGuard 0.107.71, "v0.107.72" fixed in 0.107.73', 'v0.107.71', { vulnerable_version_range: 'v0.107.72', patched_versions: 'v0.107.73' }, 'affected'],
    ['Bazarr 1.6.2, "<= 1.6.4-beta.1"', 'v1.6.2-ls366', { vulnerable_version_range: '<= 1.6.4-beta.1', patched_versions: '>= 1.6.4-beta.2' }, 'affected'],
    ['File Browser 2.57.0, "<= 2.63.23"', '2.57.0', { vulnerable_version_range: '<= 2.63.23', patched_versions: '' }, 'affected'],
    ['Sonarr 4.0.20, ">= 4.0, < 4.0.17.2950"', '4.0.20.3014-ls325', { vulnerable_version_range: '>= 4.0, < 4.0.17.2950', patched_versions: null }, 'not-affected'],
    ['Jellyfin 12.1, "< 12.0"', '12.1', { vulnerable_version_range: '< 12.0', patched_versions: '12.0' }, 'not-affected'],
    ['Portainer 2.45.5, ">= 2.21.4, < 2.45.5"', '2.45.5', { vulnerable_version_range: '>= 2.21.4, < 2.45.5', patched_versions: '2.45.5' }, 'not-affected'],
    ['Portainer 2.20, below the range\'s lower bound', '2.20.0', { vulnerable_version_range: '>= 2.21.4, < 2.45.5', patched_versions: '2.45.5' }, 'not-affected'],
    ['Quantum 2.1.0-stable, "<= 1.5.1-stable" fixed in 1.5.2-stable', '2.1.0-stable', { vulnerable_version_range: '<= 1.5.1-stable', patched_versions: '>= 1.5.2-stable' }, 'not-affected'],
    ['Quantum 2.1.0-stable, "<= 1.3.3-stable" fixed in 1.4.3-beta', '2.1.0-stable', { vulnerable_version_range: '<= 1.3.3-stable', patched_versions: '1.4.3-beta' }, 'not-affected'],
    ['Quantum 1.5.1-stable, "<= 1.5.1-stable"', '1.5.1-stable', { vulnerable_version_range: '<= 1.5.1-stable', patched_versions: '>= 1.5.2-stable' }, 'affected'],
    ['Quantum 1.3.3-stable, fixed in 1.4.3-beta', '1.3.3-stable', { vulnerable_version_range: '<= 1.3.3-stable', patched_versions: '1.4.3-beta' }, 'affected'],
    ['a channel is a release: 2.1.0-stable is not below a fix in 2.1.0', '2.1.0-stable', { vulnerable_version_range: '< 2.1.0', patched_versions: '2.1.0' }, 'not-affected'],
    ['version unknown', null, { vulnerable_version_range: '<= 3.5.2' }, 'unknown'],
    ['range unreadable, no fix', '1.0.0', { vulnerable_version_range: 'all versions', patched_versions: null }, 'unknown']
  ];
  for (const [name, installed, vuln, expected] of cases) assert.equal(affects(installed, vuln), expected, name);
});

const container = (image, version, name = 'x') => ({ Image: image, Names: [`/${name}`], Labels: version ? { 'org.opencontainers.image.version': version } : {} });

test('inventory: the projects behind the running images, with their version', () => {
  const list = inventory([
    container('lscr.io/linuxserver/bazarr:latest', 'v1.6.2-ls366', 'bazarr'),
    container('ghcr.io/flaresolverr/flaresolverr:latest', 'v3.5.2', 'flaresolverr'),
    container('ghcr.io/gtsteffaniak/filebrowser:2.1.0-stable', 'v2.1.0-stable', 'filebrowser-quantum'),
    container('filebrowser/filebrowser:latest', 'v2.63.23', 'filebrowser'),  // the original project, a different repo
    container('ollama/ollama:0.40.22', '24.04', 'mediahub-ollama'),     // the label is Ubuntu's: the pinned tag wins
    container('ghcr.io/maintainerr/maintainerr:latest', 'main', 'maintainerr'),
    container('postgres:16', null, 'db'),                               // not in the catalog
    container('mon-dashboard-dashboard', null, 'mediahub-dashboard')
  ]);
  assert.deepEqual(list.map((s) => [s.name, s.repo, s.container, s.version]), [
    ['Bazarr', 'morpheus65535/bazarr', 'bazarr', 'v1.6.2-ls366'],
    ['File Browser', 'filebrowser/filebrowser', 'filebrowser', 'v2.63.23'],
    ['FileBrowser Quantum', 'gtsteffaniak/filebrowser', 'filebrowser-quantum', '2.1.0-stable'],
    ['FlareSolverr', 'FlareSolverr/FlareSolverr', 'flaresolverr', 'v3.5.2'],
    ['Maintainerr', 'Maintainerr/Maintainerr', 'maintainerr', null],
    ['Ollama', 'ollama/ollama', 'mediahub-ollama', '0.40.22']
  ]);
});

const advisory = (id, published, severity, range, fixed) => ({
  ghsa_id: id, summary: `Faille ${id}`, severity, published_at: `${published}T10:00:00Z`, html_url: `https://github.com/advisories/${id}`,
  vulnerabilities: [{ vulnerable_version_range: range, patched_versions: fixed }]
});

test('assess: affected advisories, the worst severity, old and withdrawn ones left out', () => {
  const now = Date.parse('2026-12-17T00:00:00Z');
  const report = assess({ name: 'AdGuard Home', repo: 'AdguardTeam/AdGuardHome', version: 'v0.107.71' }, [
    advisory('GHSA-low', '2026-07-13', 'low', 'v0.107.74', 'v0.107.76'),
    advisory('GHSA-crit', '2026-03-11', 'critical', 'v0.107.72', 'v0.107.73'),
    advisory('GHSA-old', '2024-01-01', 'high', '< 0.107.80', '0.107.80'),
    { ...advisory('GHSA-gone', '2026-05-01', 'high', '< 0.107.80', '0.107.80'), withdrawn_at: '2026-05-02T00:00:00Z' }
  ], now);
  assert.equal(report.status, 'affected');
  assert.equal(report.worst, 'critical');
  assert.deepEqual(report.advisories.map((a) => [a.id, a.status]), [['GHSA-low', 'affected'], ['GHSA-crit', 'affected']]);
  const fine = assess({ name: 'Sonarr', repo: 'Sonarr/Sonarr', version: '4.0.20.3014-ls325' }, [advisory('GHSA-s', '2026-03-25', 'high', '>= 4.0, < 4.0.17.2950', null)], now);
  assert.equal(fine.status, 'ok');
  const unknown = assess({ name: 'Portainer', repo: 'portainer/portainer', version: null }, [advisory('GHSA-p', '2026-12-10', 'critical', '< 2.45.5', '2.45.5')], now);
  assert.equal(unknown.status, 'unknown');
});

// Real FileBrowser Quantum advisories (December 2026): one range per release line
test('a stable install skips the ranges of the beta line', () => {
  const now = Date.parse('2026-12-17T00:00:00Z');
  const quantum = (id, published, vulnerabilities) => ({ ghsa_id: id, summary: id, severity: 'medium', published_at: `${published}T10:00:00Z`, html_url: '', vulnerabilities });
  const pair = (stable, stableFix, beta, betaFix) => [
    { vulnerable_version_range: beta, patched_versions: betaFix },
    { vulnerable_version_range: stable, patched_versions: stableFix }
  ];
  const report = assess({ name: 'FileBrowser Quantum', version: '2.1.0-stable' }, [
    quantum('fixed-in-2.1.1', '2026-12-09', pair('<= 2.1.0-stable', '2.1.1-stable', '<= 2.2.0-beta', '2.2.1-beta')),
    quantum('both-lines', '2026-12-09', [{ vulnerable_version_range: '>= 2.1.0-stable, <= 2.2.0-beta', patched_versions: '' }]),
    quantum('fixed-in-2.1.0', '2026-11-14', pair('< 2.1.0-stable', '2.1.0-stable', '<= 2.1.4-beta', '2.1.5')),
    quantum('beta-only-numbering', '2026-10-20', pair('<= 2.0.1-stable', '2.0.2-stable', '<= 2.1.2-beta', '2.1.3-beta')),
    quantum('beta-only', '2026-10-20', [{ vulnerable_version_range: '>= 2.1.0-beta, <= 2.1.2-beta', patched_versions: '2.1.3-beta' }])
  ], now);
  assert.deepEqual(report.advisories.map((a) => [a.id, a.status]), [
    ['fixed-in-2.1.1', 'affected'], ['both-lines', 'affected'], ['fixed-in-2.1.0', 'not-affected'],
    ['beta-only-numbering', 'not-affected'], ['beta-only', 'not-affected']
  ]);
  assert.equal(report.advisories[0].fixedIn, '2.1.1-stable');      // the fix of its own line
  // Projects without channels keep every range: a fix only in a beta still means "affected"
  assert.equal(concerns('v1.6.2-ls366', { vulnerable_version_range: '<= 1.6.4-beta.1', patched_versions: '>= 1.6.4-beta.2' }), true);
  assert.equal(concerns('2.1.0-stable', { vulnerable_version_range: '<= 2.2.0-beta', patched_versions: '2.2.1-beta' }), false);
});

test('the report: versions read every time, advisories cached 12 h, a failure waits 30 min', async () => {
  let clock = Date.parse('2026-12-17T08:00:00Z');
  let calls = 0;
  let down = false;
  let version = 'v3.5.2';
  const fetchImpl = async (url) => {
    calls++;
    if (down) return { ok: false, status: 403, json: async () => ({}) };
    assert.match(url, /\/repos\/FlareSolverr\/FlareSolverr\/security-advisories\?state=published/);
    return { ok: true, status: 200, json: async () => [advisory('GHSA-f', '2026-10-18', 'medium', '<= 3.5.2', '3.5.3')] };
  };
  const stack = createStackSecurity({ listContainers: async () => [container(`ghcr.io/flaresolverr/flaresolverr:latest`, version, 'flaresolverr')], fetchImpl, now: () => clock });
  const quiet = console.warn; console.warn = () => {};
  try {
    const [a, b] = await Promise.all([stack.get(), stack.get()]);   // concurrent calls: one request
    assert.equal(calls, 1);
    assert.equal(a.software[0].status, 'affected');
    assert.equal(b.software[0].status, 'affected');

    version = 'v3.5.3';                                                // updated: seen at once, no new request
    assert.equal((await stack.get()).software[0].status, 'ok');
    assert.equal(calls, 1);

    clock += 13 * 60 * 60 * 1000;                                      // 13 h later GitHub refuses
    down = true;
    version = 'v3.5.2';
    const later = await stack.get();
    assert.equal(calls, 2);
    assert.equal(later.software[0].status, 'affected');                // the known advisories are kept
    assert.equal(later.software[0].stale, true);
    for (let i = 0; i < 5; i++) await stack.get();                     // checks every minute: no new request
    assert.equal(calls, 2);
    clock += 31 * 60 * 1000;                                           // after 30 min, it tries again
    down = false;
    const back = await stack.get();
    assert.equal(calls, 3);
    assert.equal(back.software[0].stale, undefined);
  } finally {
    console.warn = quiet;
  }
});

test('a project never fetched and unreachable is reported as an error, not as fine', async () => {
  const stack = createStackSecurity({
    listContainers: async () => [container('ghcr.io/autobrr/autobrr:latest', 'v1.86.0', 'autobrr')],
    fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) })
  });
  const quiet = console.warn; console.warn = () => {};
  try {
    assert.equal((await stack.get()).software[0].status, 'error');
  } finally {
    console.warn = quiet;
  }
});

test('versions asked to the program itself when the image has none, kept 10 min, retried 2 min after a failure', async () => {
  let clock = Date.parse('2026-12-17T08:00:00Z');
  let asked = 0;
  let answer = async () => { throw new Error('fetch failed'); };
  const stack = createStackSecurity({
    listContainers: async () => [
      container('fallenbagel/jellyseerr:latest', null, 'jellyseerr'),
      container('ghcr.io/flaresolverr/flaresolverr:latest', 'v3.5.2', 'flaresolverr')
    ],
    versionProbes: {
      'fallenbagel/jellyseerr': { ask: () => { asked++; return answer(); } },
      'FlareSolverr/FlareSolverr': { ask: () => { throw new Error('never asked: the label gives the version'); } }
    },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => [] }),
    now: () => clock
  });
  const versionOf = async (name) => (await stack.get()).software.find((s) => s.container === name).version;
  const quiet = console.warn; console.warn = () => {};
  try {
    assert.equal(await versionOf('jellyseerr'), null);                 // down from the start: unknown
    assert.equal(await versionOf('flaresolverr'), 'v3.5.2');
    assert.equal(asked, 1);
    clock += 2 * 60 * 1000;                                            // asked again after 2 min
    answer = async () => '2.7.3';
    await Promise.all([stack.get(), stack.get()]);                     // concurrent calls: asked once
    assert.equal(asked, 2);
    assert.equal(await versionOf('jellyseerr'), '2.7.3');
    assert.equal(asked, 2);                                            // kept: the alert checks run every minute

    clock += 11 * 60 * 1000;                                           // 11 min later Jellyseerr is down
    answer = async () => { throw new Error('fetch failed'); };
    assert.equal(await versionOf('jellyseerr'), '2.7.3');              // last known version kept (no false "Rétabli")
    assert.equal(asked, 3);
    clock += 60 * 1000;
    await stack.get();
    assert.equal(asked, 3);                                            // not hammered
    clock += 2 * 60 * 1000;                                            // asked again after 2 min
    answer = async () => 'not a version';
    assert.equal(await versionOf('jellyseerr'), '2.7.3');              // an odd answer is no version either
    assert.equal(asked, 4);
    clock += 2 * 60 * 1000;
    answer = async () => '3.5.2';                                      // updated
    assert.equal(await versionOf('jellyseerr'), '3.5.2');
  } finally {
    console.warn = quiet;
  }
});

test('Veille: news items naming an installed program, whole words, nothing for programs not installed', () => {
  const installed = new Set(['jellyfin/jellyfin', 'qbittorrent/qBittorrent', 'rogerfar/rdt-client', 'gtsteffaniak/filebrowser', 'fallenbagel/jellyseerr', 'ollama/ollama']);
  const cases = [
    ['Jellyfin 10.11 released with a new player', ['Jellyfin']],
    ['Critical flaw in qBittorrent WebUI', ['qBittorrent']],
    ['someone/ollama-webui: a chat UI for local models', ['Ollama']],                 // a repository name
    ['RDT-Client adds Torbox support', ['RDT Client']],
    ['Seerr 3.0: Jellyseerr and Overseerr merge', ['Jellyseerr']],
    ['Overseerr is now part of Seerr', ['Jellyseerr']],
    ['FileBrowser Quantum 2.2 beta', ['FileBrowser Quantum']],                        // the installed one only
    ['Jellyfin vs Plex vs Emby, and qbittorrent settings', ['Jellyfin', 'qBittorrent']],
    ['Building a file browser in Rust', []],                                          // the common phrase
    ['Jellyfinish line for the marathon', []],                                        // not a whole word
    ['Sonarr v5 is out', []],                                                         // not installed here
    ['AdGuard Home 0.108 released', []]                                               // removed from this server
  ];
  for (const [text, expected] of cases) assert.deepEqual(softwareMentioned(text, installed), expected, text);
  assert.deepEqual(softwareMentioned(null, installed), []);
  // After the migration: Seerr, under all its names
  assert.deepEqual(softwareMentioned('Overseerr 1.34 security fix', new Set(['seerr-team/seerr'])), ['Seerr']);
});

test('Veille matcher: the installed programs read at most once a minute', async () => {
  let clock = 0;
  let reads = 0;
  let images = [container('jellyfin/jellyfin:12.1', null, 'jellyfin')];
  const stack = createStackSecurity({ listContainers: async () => { reads++; return images; }, now: () => clock });
  assert.deepEqual((await stack.matcher())('Jellyfin 12.2 is out'), ['Jellyfin']);
  images = [...images, container('ollama/ollama:0.40.22', null, 'ollama')];
  assert.deepEqual((await stack.matcher())('Ollama 0.41'), []);                     // same minute: cached list
  assert.equal(reads, 1);
  clock += 60 * 1000;
  assert.deepEqual((await stack.matcher())('Ollama 0.41'), ['Ollama']);
  assert.equal(reads, 2);
});

// Real Portainer advisories (December 2026): one range per release line
test('several ranges in an advisory: the release line of the installed version decides', () => {
  const now = Date.parse('2026-12-17T12:00:00Z');
  const portainer = (id, vulnerabilities) => ({ ghsa_id: id, summary: id, severity: 'high', published_at: '2026-12-10T10:00:00Z', html_url: '', vulnerabilities });
  const range = (r, fix) => ({ vulnerable_version_range: r, patched_versions: fix });
  const report = assess({ name: 'Portainer', version: '2.45.5' }, [
    portainer('lts-left-open', [range('>= 2.40.0, < 2.45.2', '2.45.2'), range('>= 2.39.0', '')]),
    portainer('fixed-in-2.45.6', [range('>= 2.27.0, < 2.45.6', '2.45.6'), range('>= 3.0.0, < 3.2.1', '3.2.1')]),
    portainer('fixed-in-2.45.5', [range('>= 2.21.4, < 2.45.0', null), range('>= 2.45.0, < 2.45.5', '2.45.5'), range('>= 3.0.0, < 3.2.0', '3.2.0')]),
    portainer('no-lower-bound-line', [range('< 2.40.0', ''), range('>= 2.40.0, < 2.45.4', '2.45.4')])
  ], now);
  assert.deepEqual(report.advisories.map((a) => [a.id, a.status, a.fixedIn]), [
    ['lts-left-open', 'not-affected', '2.45.2'],
    ['fixed-in-2.45.6', 'affected', '2.45.6'],
    ['fixed-in-2.45.5', 'not-affected', '2.45.5'],
    ['no-lower-bound-line', 'not-affected', '2.45.4']
  ]);
  // The old LTS line is still reported as affected
  assert.equal(assess({ name: 'Portainer', version: '2.39.8' }, [portainer('lts-left-open', [range('>= 2.40.0, < 2.45.2', '2.45.2'), range('>= 2.39.0', '')])], now).status, 'affected');
  // One range, or a version that can't be read: unchanged
  const one = [range('<= 3.5.1', '3.5.2')];
  assert.equal(branchOf('2.7.3', one), one);
  assert.equal(branchOf(null, one), one);
});

test('an "always" probe wins over the image version, which stays the fallback (Jellyfin: label 12.1, runs 12.4.0)', async () => {
  let answer = async () => '12.4.0';
  const stack = createStackSecurity({
    listContainers: async () => [container('jellyfin/jellyfin:latest', '12.1', 'jellyfin'), container('ghcr.io/seerr-team/seerr:v3.5.2', null, 'seerr')],
    versionProbes: {
      'jellyfin/jellyfin': { ask: () => answer(), always: true },
      'seerr-team/seerr': { ask: () => { throw new Error('never asked: the tag gives the version'); } }
    },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => [] })
  });
  const quiet = console.warn; console.warn = () => {};
  try {
    const report = await stack.get();
    assert.deepEqual(report.software.map((s) => [s.name, s.container, s.version]), [['Jellyfin', 'jellyfin', '12.4.0'], ['Seerr', 'seerr', 'v3.5.2']]);
    const fresh = createStackSecurity({
      listContainers: async () => [container('jellyfin/jellyfin:latest', '12.1', 'jellyfin')],
      versionProbes: { 'jellyfin/jellyfin': { ask: async () => { throw new Error('down'); }, always: true } },
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => [] })
    });
    assert.equal((await fresh.get()).software[0].version, '12.1');    // never answered: the label
  } finally {
    console.warn = quiet;
  }
});
