// Veille, "Me concerne": the security advisories of the software this server actually runs.
// Inventory: the running containers (image, version label). Advisories: the ones each project
// publishes on GitHub (repository security advisories), with the versions they affect. For each
// advisory, the installed version tells whether this server is affected, not, or unknown.

const GITHUB = 'https://api.github.com';
const REFRESH_MS = 12 * 60 * 60 * 1000;   // twice a day: 60 unauthenticated GitHub calls an hour
const RECENT_DAYS = 365;                   // older advisories are not shown

// Images whose source label points to a packaging repo (linuxserver, jellyfin-packaging…) or
// that carry none: the project's own repo, where its advisories are published
// keywords: how news items name the program (Veille), whole words only
const CATALOG = [
  { image: /(^|\/)jellyfin\/jellyfin(:|$)/, repo: 'jellyfin/jellyfin', name: 'Jellyfin', keywords: /\bjellyfin\b/i },
  { image: /linuxserver\/sonarr(:|$)/, repo: 'Sonarr/Sonarr', name: 'Sonarr', keywords: /\bsonarr\b/i },
  { image: /linuxserver\/radarr(:|$)/, repo: 'Radarr/Radarr', name: 'Radarr', keywords: /\bradarr\b/i },
  { image: /linuxserver\/prowlarr(:|$)/, repo: 'Prowlarr/Prowlarr', name: 'Prowlarr', keywords: /\bprowlarr\b/i },
  { image: /linuxserver\/bazarr(:|$)/, repo: 'morpheus65535/bazarr', name: 'Bazarr', keywords: /\bbazarr\b/i },
  { image: /linuxserver\/qbittorrent(:|$)/, repo: 'qbittorrent/qBittorrent', name: 'qBittorrent', keywords: /\bqbittorrent\b/i },
  { image: /linuxserver\/heimdall(:|$)/, repo: 'linuxserver/Heimdall', name: 'Heimdall', keywords: /\bheimdall\b/i },
  // Jellyseerr and Overseerr merged into Seerr (2026); its news may still use the old names
  { image: /(^|\/)seerr-team\/seerr(:|$)/, repo: 'seerr-team/seerr', name: 'Seerr', keywords: /\b(?:seerr|jellyseerr|overseerr)\b/i },
  { image: /(^|\/)fallenbagel\/jellyseerr(:|$)/, repo: 'fallenbagel/jellyseerr', name: 'Jellyseerr', keywords: /\b(?:jellyseerr|seerr)\b/i },
  { image: /(^|\/)adguard\/adguardhome(:|$)/, repo: 'AdguardTeam/AdGuardHome', name: 'AdGuard Home', keywords: /\badguard ?home\b/i },
  // "a file browser" is a common phrase: only the project's own spelling
  { image: /(^|\/)filebrowser\/filebrowser(:|$)/, repo: 'filebrowser/filebrowser', name: 'File Browser', keywords: /\bfilebrowser\b/i },
  { image: /(^|\/)(gtsteffaniak|gtstef)\/filebrowser(:|$)/, repo: 'gtsteffaniak/filebrowser', name: 'FileBrowser Quantum', keywords: /\bfilebrowser\b/i },
  { image: /flaresolverr\/flaresolverr(:|$)/, repo: 'FlareSolverr/FlareSolverr', name: 'FlareSolverr', keywords: /\bflaresolverr\b/i },
  { image: /autobrr\/autobrr(:|$)/, repo: 'autobrr/autobrr', name: 'autobrr', keywords: /\bautobrr\b/i },
  { image: /maintainerr\/maintainerr(:|$)/, repo: 'Maintainerr/Maintainerr', name: 'Maintainerr', keywords: /\bmaintainerr\b/i },
  { image: /(^|\/)rogerfar\/rdtclient(:|$)/, repo: 'rogerfar/rdt-client', name: 'RDT Client', keywords: /\brdt[- ]?client\b/i },
  { image: /(^|\/)portainer\/portainer-ce(:|$)/, repo: 'portainer/portainer', name: 'Portainer', keywords: /\bportainer\b/i },
  { image: /(^|\/)ollama\/ollama(:|$)/, repo: 'ollama/ollama', name: 'Ollama', keywords: /\bollama\b/i },
  { image: /(^|\/)binwiederhier\/ntfy(:|$)/, repo: 'binwiederhier/ntfy', name: 'ntfy', keywords: /\bntfy\b/i },
  { image: /(^|\/)tecnativa\/docker-socket-proxy(:|$)/, repo: 'Tecnativa/docker-socket-proxy', name: 'Docker socket proxy', keywords: /\bdocker[- ]socket[- ]proxy\b/i }
];

// ── Versions ─────────────────────────────────────────────────────────────────

// "v1.6.2-ls366" → { main: [1,6,2], pre: null }; "1.6.4-beta.1" → { main: [1,6,4], pre: ['beta',1] }
// Packaging suffixes (linuxserver "-ls366", Alpine "-r2") are dropped, and so is a release channel
// ("2.1.0-stable", FileBrowser Quantum): it names a release, not a pre-release. null: not a version.
export function parseVersion(raw) {
  const s = String(raw ?? '').trim().replace(/^v/i, '').replace(/(-r\d+)?-ls\d+$/i, '').replace(/-r\d+$/i, '').replace(/-stable(-slim)?$/i, '');
  const m = s.match(/^(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?$/);
  if (!m) return null;
  const pre = m[2] ? m[2].split('.').map((p) => (/^\d+$/.test(p) ? Number(p) : p)) : null;
  return { main: m[1].split('.').map(Number), pre };
}

// <0, 0, >0 like a sort comparator; missing segments count as 0, a pre-release comes before its release
export function compareVersions(a, b) {
  for (let i = 0; i < Math.max(a.main.length, b.main.length); i++) {
    const d = (a.main[i] ?? 0) - (b.main[i] ?? 0);
    if (d) return d;
  }
  if (!a.pre || !b.pre) return (a.pre ? -1 : 0) - (b.pre ? -1 : 0);
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i], y = b.pre[i];
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x - y;
    return String(x) < String(y) ? -1 : 1;
  }
  return 0;
}

// ">= 2.21.4, < 2.45.5" → [{ op: '>=', v }, { op: '<', v }]; a bare version → [{ op: '=', v }].
// null when any part can't be read.
export function parseRange(range) {
  if (!range || typeof range !== 'string') return null;
  const parts = range.split(',').map((p) => p.trim()).filter(Boolean);
  const out = [];
  for (const part of parts) {
    const m = part.match(/^(<=|>=|<|>|=)?\s*(.+)$/);
    const v = m && parseVersion(m[2]);
    if (!v) return null;
    out.push({ op: m[1] || '=', v });
  }
  return out.length ? out : null;
}

const satisfies = (version, { op, v }) => {
  const c = compareVersions(version, v);
  return { '<': c < 0, '<=': c <= 0, '>': c > 0, '>=': c >= 0, '=': c === 0 }[op];
};

// 'affected' | 'not-affected' | 'unknown' for one vulnerability of an advisory. When the fixed
// version is known, below it means affected (within the range's lower bound, if any): some
// projects list a single version as the range ("v0.107.72") although every older one is too.
export function affects(installedRaw, { vulnerable_version_range: range, patched_versions: patched }) {
  const installed = parseVersion(installedRaw);
  if (!installed) return 'unknown';
  const constraints = parseRange(range);
  const fixed = parseRange(String(patched ?? '').split(',')[0].replace(/^>=\s*/, ''));
  const lower = constraints?.filter((c) => c.op === '>=' || c.op === '>') ?? [];
  if (fixed?.length === 1 && fixed[0].op === '=') {
    const below = compareVersions(installed, fixed[0].v) < 0;
    return below && lower.every((c) => satisfies(installed, c)) ? 'affected' : 'not-affected';
  }
  if (!constraints) return 'unknown';
  return constraints.every((c) => satisfies(installed, c)) ? 'affected' : 'not-affected';
}

// Projects with release channels (FileBrowser Quantum) keep two version lines whose numbers
// overlap: "2.1.0-stable" came out after "2.1.5-beta". Their advisories give one range per
// line, so a stable install is only concerned by the ranges that aren't about pre-releases.
const PRERELEASE = /-(alpha|beta|rc)\b/i;
export function concerns(installedRaw, { vulnerable_version_range: range, patched_versions: patched }) {
  if (!/-stable(-slim)?$/i.test(String(installedRaw ?? ''))) return true;
  const text = `${range ?? ''} ${patched ?? ''}`;
  return /-stable/i.test(text) || !PRERELEASE.test(text);
}

// Several ranges in one advisory are usually several release lines (Portainer: ">= 2.40.0,
// < 2.45.2" fixed in 2.45.2, and ">= 2.39.0" with no fix for the old 2.39 LTS). The line the
// installed version belongs to is the one whose lower bound is the closest below it: only
// that one decides. A range without a lower bound starts below every other.
const lowerBound = (v) => (parseRange(v.vulnerable_version_range) ?? [])
  .filter((c) => c.op === '>=' || c.op === '>')
  .map((c) => c.v)
  .sort((x, y) => compareVersions(y, x))[0] ?? null;
export function branchOf(installedRaw, vulns) {
  const installed = parseVersion(installedRaw);
  if (!installed || vulns.length < 2) return vulns;
  const lines = vulns.map((v) => ({ v, lower: lowerBound(v) })).filter((l) => !l.lower || compareVersions(installed, l.lower) >= 0);
  if (!lines.length) return vulns;
  const closest = lines.map((l) => l.lower).reduce((x, y) => (!x ? y : !y ? x : compareVersions(x, y) >= 0 ? x : y));
  return lines.filter((l) => (closest ? l.lower && compareVersions(l.lower, closest) === 0 : !l.lower)).map((l) => l.v);
}

// ── Inventory ────────────────────────────────────────────────────────────────

// A pinned tag (ollama:0.40.22) says which version runs; a :latest image tells through its label.
// The tag goes first: some labels describe the base image (Ollama's "24.04" is Ubuntu's).
const versionOf = (container) => {
  const tag = String(container.Image ?? '').split(':')[1];
  if (parseVersion(tag)) return tag;
  const label = container.Labels?.['org.opencontainers.image.version'];
  return parseVersion(label) ? label : null;
};

// Running containers → [{ name, repo, container, version }], one per project
export function inventory(containers) {
  const found = new Map();
  for (const c of containers) {
    const entry = CATALOG.find((e) => e.image.test(String(c.Image ?? '')));
    if (!entry || found.has(entry.repo)) continue;
    found.set(entry.repo, { name: entry.name, repo: entry.repo, container: (c.Names?.[0] ?? '').replace(/^\//, ''), version: versionOf(c) });
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// Veille: the installed programs a news item names (title, excerpt, repository name…)
export function softwareMentioned(text, repos) {
  const s = String(text ?? '');
  return [...new Set(CATALOG.filter((e) => repos.has(e.repo) && e.keywords.test(s)).map((e) => e.name))];
}

// ── Advisories ───────────────────────────────────────────────────────────────

const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 };

// One project's advisories, newest first, each with its status for the installed version
export function assess(software, advisories, now = Date.now()) {
  const since = new Date(now - RECENT_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const items = advisories
    .filter((a) => (a.published_at ?? '') >= since && a.state !== 'withdrawn' && !a.withdrawn_at)
    .map((a) => {
      const all = a.vulnerabilities?.length ? a.vulnerabilities : [{}];
      const vulns = branchOf(software.version, all.filter((v) => concerns(software.version, v)));
      const statuses = vulns.map((v) => affects(software.version, v));
      const status = statuses.includes('affected') ? 'affected' : statuses.includes('unknown') ? 'unknown' : 'not-affected';
      return {
        id: a.ghsa_id,
        summary: a.summary,
        severity: a.severity ?? 'unknown',
        published: a.published_at?.slice(0, 10) ?? null,
        url: a.html_url,
        range: (vulns[0] ?? all[0]).vulnerable_version_range ?? null,
        fixedIn: (vulns[0] ?? all[0]).patched_versions || null,
        status
      };
    })
    .sort((x, y) => (y.published ?? '').localeCompare(x.published ?? ''));
  const affected = items.filter((i) => i.status === 'affected');
  const worst = affected.map((i) => i.severity).sort((x, y) => (SEVERITY_ORDER[x] ?? 9) - (SEVERITY_ORDER[y] ?? 9))[0] ?? null;
  const status = affected.length ? 'affected' : !software.version && items.length ? 'unknown' : 'ok';
  return { ...software, status, worst, advisories: items };
}

// Report for the page and the alerts. The inventory is read on every call (local, quick): a
// container just updated shows at once. Each project's advisories are cached 12 h; after a
// failed request (GitHub down, rate limit) that project waits 30 min, keeping what it had, so
// the alert monitor's checks every minute never hammer GitHub.
const RETRY_AFTER_FAILURE_MS = 30 * 60 * 1000;

// Images without a version (no pinned tag, no label: Seerr, Portainer) are asked through
// their own API; `always` ones even when the image has one (Jellyfin's label says 12.1 while
// it runs 12.4.0), the image's version staying the fallback. A version is kept 10 min; after a failure, asked again in 2 min,
// keeping the last known one meanwhile: an outage doesn't change what is installed, and an
// unknown version would end the program's flaw alert with a false "Rétabli".
const PROBE_TTL_MS = 10 * 60 * 1000;
const PROBE_RETRY_MS = 2 * 60 * 1000;
// The Veille tags its items every 45 s: the installed programs are read at most once a minute
const INSTALLED_TTL_MS = 60 * 1000;

export function createStackSecurity({ listContainers, versionProbes = {}, fetchImpl = fetch, now = Date.now }) {
  const cache = new Map();     // repo → { advisories, fetchedAt, failedAt }
  const pending = new Map();   // repo → request in flight, shared by concurrent calls
  const probed = new Map();    // repo → { version, at, failed }
  let repos = null;            // installed repos for matcher(): { set, at }

  const probing = new Map();    // repo → request in flight, shared by concurrent calls
  const probeVersion = async (repo) => {
    const entry = probed.get(repo);
    if (entry && now() - entry.at < (entry.failed ? PROBE_RETRY_MS : PROBE_TTL_MS)) return entry.version;
    if (!probing.has(repo)) {
      probing.set(repo, (async () => {
        let version = null;
        try {
          const v = await versionProbes[repo].ask();
          version = parseVersion(v) ? String(v) : null;
          if (!version) console.warn(`⚠️  Me concerne : version de ${repo} illisible (${JSON.stringify(v)})`);
        } catch (err) {
          console.warn(`⚠️  Me concerne : version de ${repo} — ${err.message}`);
        }
        probed.set(repo, version ? { version, at: now(), failed: false } : { version: entry?.version ?? null, at: now(), failed: true });
        return probed.get(repo).version;
      })().finally(() => probing.delete(repo)));
    }
    return probing.get(repo);
  };

  const installed = async () => {
    const software = inventory(await listContainers());
    return Promise.all(software.map(async (s) => {
      const probe = versionProbes[s.repo];
      if (!probe || (s.version && !probe.always)) return s;
      return { ...s, version: (await probeVersion(s.repo)) ?? s.version };
    }));
  };

  const headers = () => ({
    Accept: 'application/vnd.github+json',
    'User-Agent': 'mediahub-dashboard',
    ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {})
  });

  // Follows renamed repositories (GitHub answers with a redirect)
  const fetchAdvisories = async (repo) => {
    const r = await fetchImpl(`${GITHUB}/repos/${repo}/security-advisories?state=published&per_page=100`, { headers: headers(), signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`GitHub HTTP ${r.status}`);
    return r.json();
  };

  const advisoriesOf = async (repo) => {
    const entry = cache.get(repo);
    const fresh = entry?.advisories && now() - entry.fetchedAt < REFRESH_MS;
    const waiting = entry?.failedAt && now() - entry.failedAt < RETRY_AFTER_FAILURE_MS;
    if (fresh || waiting) return entry;
    if (!pending.has(repo)) {
      pending.set(repo, fetchAdvisories(repo)
        .then((advisories) => cache.set(repo, { advisories, fetchedAt: now(), failedAt: null }).get(repo))
        .catch((err) => {
          console.warn(`⚠️  Me concerne : avis de ${repo} — ${err.message}`);
          return cache.set(repo, { ...entry, failedAt: now() }).get(repo);
        })
        .finally(() => pending.delete(repo)));
    }
    return pending.get(repo);
  };

  return {
    async get() {
      const software = await installed();
      const results = await Promise.all(software.map(async (s) => {
        const entry = await advisoriesOf(s.repo);
        if (!entry?.advisories) return { ...s, status: 'error', worst: null, advisories: [] };
        // stale: the last refresh failed, these are the advisories known before
        return { ...assess(s, entry.advisories, now()), ...(entry.failedAt ? { stale: true } : {}) };
      }));
      const fetched = [...cache.values()].map((e) => e.fetchedAt).filter(Boolean);
      return { checkedAt: fetched.length ? new Date(Math.min(...fetched)).toISOString() : null, software: results };
    },

    // For the Veille: text → names of the installed programs it mentions
    async matcher() {
      if (!repos || now() - repos.at >= INSTALLED_TTL_MS) {
        repos = { set: new Set(inventory(await listContainers()).map((s) => s.repo)), at: now() };
      }
      const { set } = repos;
      return (text) => softwareMentioned(text, set);
    }
  };
}
