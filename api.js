import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import Docker from 'dockerode';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { createServer } from 'http';
import { readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import os from 'os';
import { google } from 'googleapis';
import { ipAllowlist, authRoutes, requireAuth, sameOriginOnly, internalSessionCookie } from './server/security.js';
import { watchRoutes } from './server/watch.js';
import { tailscaleAuth, TailscaleAuthError, tailscaleConfigured, tailscaleTailnet } from './server/tailscale.js';
import { warmUpLocalModel } from './server/ai-summary.js';
import { startAlertMonitor } from './server/alerts.js';
import { startDailyBackup } from './server/backup.js';
import { createInboxHealth } from './server/inbox-health.js';
import { createStackSecurity } from './server/stack-security.js';
import { requestTimeout } from './server/timeout.js';
import { parseSwap } from './server/memory.js';

const app = express();
// execFile never goes through a shell, so values from config can't inject commands
const execFileAsync = promisify(execFile);
// Uses DOCKER_HOST (tcp://docker-proxy:2375, read-only proxy) when set, else the local socket
const docker = new Docker();
const DIST_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
// Writable state (Docker volume): tech-watch read / saved marks
const DATA_DIR = process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');

// Cache for reducing repeated API calls
const cache = {
  dockerContainers:       { data: null, timestamp: 0, ttl: 10000  },
  tailscaleDevices:       { data: null, timestamp: 0, ttl: 30000  },
  orangePing:             { data: null, timestamp: 0, ttl: 30000  },
  jellyfinMovies:         { data: null, timestamp: 0, ttl: 60000  },
  serviceUpdates:         { data: null, timestamp: 0, ttl: 300000 },
  jellyseerRequests:      { data: null, timestamp: 0, ttl: 60000  },
  jellyseerRecentlyAdded: { data: null, timestamp: 0, ttl: 60000  },
  gmailInboxes:           { data: null, timestamp: 0, ttl: 120000 },
  systemResources:        { data: null, timestamp: 0, ttl: 8000   },
  weather:                { data: null, timestamp: 0, ttl: 600000 },
  qbittorrentStats:       { data: null, timestamp: 0, ttl: 10000  },
  systemStatus:           { data: null, timestamp: 0, ttl: 30000  },
  spotify:                { data: null, timestamp: 0, ttl: 5000   },
};

const getCacheData = (key) => {
  const cached = cache[key];
  if (cached && Date.now() - cached.timestamp < cached.ttl) {
    return cached.data;
  }
  return null;
};

const setCacheData = (key, data) => {
  cache[key].data = data;
  cache[key].timestamp = Date.now();
};

// ── Resilience for upstream checks ───────────────────────────────────────────
// Calls to Real-Debrid, Tailscale or Google over a home connection fail
// transiently (DNS hiccups, slow first TLS handshake, brief Tailscale rebinds).
// Retry once, and only report an outage once it has lasted, so tiles don't flap.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const withRetry = async (fn, { retries = 1, delayMs = 1500, isPermanent = () => false } = {}) => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= retries || isPermanent(err)) throw err;
      await sleep(delayMs);
    }
  }
};

// fetch with a deadline: a hung upstream must not hold the dashboard request open
const UPSTREAM_TIMEOUT_MS = 8000;
const fetchUpstream = (url, init = {}) => fetch(url, { ...init, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });

// Reject if a promise takes longer than ms (for clients without a timeout option)
const withTimeout = (promise, ms) => Promise.race([
  promise,
  sleep(ms).then(() => { throw Object.assign(new Error(`timed out after ${ms} ms`), { name: 'TimeoutError' }); })
]);

// GET with timeout; 5xx / 429 count as transient failures (thrown, so retried)
const probe = (url, headers, timeoutMs = 10000) => withRetry(async () => {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (r.status >= 500 || r.status === 429) throw new Error(`HTTP ${r.status}`);
  return r;
});

// A service is reported down only after DOWN_AFTER_MS without a successful
// check; a rejected key is reported at once since it never fixes itself.
const DOWN_AFTER_MS = 3 * 60 * 1000;
const SERVER_STARTED_AT = Date.now();
const lastHealthy = new Map();

const settleHealth = (key, { ok, authError = false, reason }) => {
  if (ok) {
    lastHealthy.set(key, Date.now());
    return { active: true, configured: true };
  }
  if (authError) return { active: false, configured: true, reason: 'auth' };
  console.warn(`⚠️  ${key} check failed: ${reason}`);
  const since = lastHealthy.get(key) ?? SERVER_STARTED_AT;
  return Date.now() - since < DOWN_AFTER_MS
    ? { active: true, configured: true, degraded: true }
    : { active: false, configured: true, reason: 'unreachable' };
};

const checkUpstream = async (key, url, headers) => {
  try {
    const r = await probe(url, headers);
    return settleHealth(key, { ok: r.ok, authError: r.status === 401 || r.status === 403, reason: `HTTP ${r.status}` });
  } catch (err) {
    return settleHealth(key, { ok: false, reason: err.name === 'TimeoutError' ? 'timeout' : (err.cause?.code || err.message) });
  }
};

// ── Network allowlist — first, so blocked clients get nothing else ────────────
app.use(ipAllowlist());

// ── Security headers + Content-Security-Policy (frontend is served from here) ─
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      // framer-motion animates through inline style attributes
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      // TMDB posters, Jellyseerr avatars (relative or Gravatar/Plex)
      imgSrc: ["'self'", 'data:', 'https:', ...(() => { try { return [new URL(process.env.JELLYSEERR_URL).origin]; } catch { return []; } })()],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      formAction: ["'self'"],
      baseUri: ["'self'"],
      // Served over plain HTTP inside Tailscale — don't force https sub-requests
      upgradeInsecureRequests: null
    }
  },
  crossOriginEmbedderPolicy: false,
  hsts: false
}));

// ── Rate limiting — generous for personal use (200 req/min per IP) ─────────────
app.use('/api/', rateLimit({
  windowMs: 60 * 1000,
  limit: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please slow down.' }
}));

// ── Request timeout (prevent hung connections) ────────────────────────────────
// The speedtest CLI alone may take up to 90 s (its own execFile timeout)
app.use(requestTimeout(30000, { '/api/network/orange-speed-test': 120000 }));

// Limit body size — except an Obsidian note (summary, key points, image links), parsed first
app.use('/api/watch/obsidian', express.json({ limit: '256kb' }));
app.use(express.json({ limit: '10kb' }));

// ── Authentication: same-origin writes, login routes, then lock the rest of /api ─
app.use(sameOriginOnly);
authRoutes(app);
app.use(requireAuth);

// ============= PING FUNCTIONALITY =============
// Network monitoring servers (configurable via environment variables)
// Defaults: Public DNS servers that are reliably reachable worldwide
const NETWORK_SERVERS = {
  // Primary: Google DNS (highly available, low latency worldwide)
  'google-dns': { 
    host: process.env.NETWORK_SERVER_1 || '8.8.8.8', 
    alias: 'google-dns',
    label: 'Google DNS' 
  },
  // Secondary: Cloudflare DNS (backup, excellent latency)
  'cloudflare-dns': { 
    host: process.env.NETWORK_SERVER_2 || '1.1.1.1', 
    alias: 'cloudflare-dns',
    label: 'Cloudflare DNS' 
  }
};

// Legacy support: Allow custom Orange CI servers via environment
const CUSTOM_SERVERS = process.env.CUSTOM_NETWORK_SERVERS 
  ? JSON.parse(process.env.CUSTOM_NETWORK_SERVERS)
  : null;

// Ping function with timeout and retry logic
const SAFE_HOST = /^[a-zA-Z0-9.-]+$/;

const pingHost = async (host, timeout = 5000) => {
  try {
    if (!SAFE_HOST.test(host)) throw new Error('Invalid host');
    // Method 1: Try fping first — -p 100 spaces pings 100ms apart → ~300ms total vs ~2s default
    try {
      // fping -q prints its summary on stderr
      const { stderr: stdout } = await execFileAsync(
        'fping', ['-q', '-c', '3', '-p', '100', '-t', String(timeout), host],
        { timeout }
      );
      // fping summary: "host : xmt/rcv/%loss = min/avg/max"
      const summary = stdout.match(/=\s*([\d.]+)\/([\d.]+)\/([\d.]+)/);
      if (summary) {
        return {
          success: true,
          minLatency: Math.round(parseFloat(summary[1])),
          avgLatency: Math.round(parseFloat(summary[2])),
          maxLatency: Math.round(parseFloat(summary[3]))
        };
      }
      // Fallback: individual time format "host : t1 t2 t3"
      const times = stdout.match(/([\d.]+)\s+/g)?.map(x => parseFloat(x));
      if (times?.length) {
        return {
          success: true,
          avgLatency: Math.round(times.reduce((a, b) => a + b) / times.length),
          minLatency: Math.round(Math.min(...times)),
          maxLatency: Math.round(Math.max(...times))
        };
      }
    } catch (e1) {
      // fping failed, try ping
      const { stdout } = await execFileAsync('ping', ['-c', '3', '-W', '2', host], { timeout });
      
      // Parse ping output: "min/avg/max/stddev = 45.1/45.2/45.3/0.1 ms"
      const match = stdout.match(/= ([\d.]+)\/([\d.]+)\/([\d.]+)\/([\d.]+)/);
      if (match) {
        return {
          success: true,
          minLatency: Math.round(parseFloat(match[1])),
          avgLatency: Math.round(parseFloat(match[2])),
          maxLatency: Math.round(parseFloat(match[3]))
        };
      }
      
      // Try alternative ping parsing for some systems
      const altMatch = stdout.match(/time=([\d.]+)\s*ms/g);
      if (altMatch && altMatch.length > 0) {
        const times = altMatch.map(x => parseFloat(x.match(/[\d.]+/)[0]));
        return {
          success: true,
          avgLatency: Math.round(times.reduce((a, b) => a + b) / times.length),
          minLatency: Math.round(Math.min(...times)),
          maxLatency: Math.round(Math.max(...times))
        };
      }
    }
    
    // Method 2: Fallback to nslookup + timing (for containers without ICMP)
    const start = Date.now();
    try {
      await execFileAsync('nslookup', [host, '8.8.8.8'], { timeout: 2000 });
      const latency = Date.now() - start;
      return {
        success: true,
        avgLatency: latency,
        minLatency: latency,
        maxLatency: latency,
        method: 'dns'
      };
    } catch (e) {
      // DNS lookup failed too
    }
    
    // Method 3: Curl HEAD request timing
    const curlStart = Date.now();
    try {
      await execFileAsync('curl', ['-sI', '--max-time', '3', '--connect-timeout', '2', `http://${host}`], { timeout: 4000 });
      const curlLatency = Date.now() - curlStart;
      return {
        success: true,
        avgLatency: curlLatency,
        minLatency: curlLatency,
        maxLatency: curlLatency,
        method: 'http'
      };
    } catch (e) {
      // HTTP test also failed
    }
    
    throw new Error('All ping methods failed (ICMP, DNS, HTTP)');
  } catch (error) {
    console.warn(`⚠️  Ping failed for ${host}: ${error.message}`);
    return {
      success: false,
      error: error.message,
      avgLatency: null,
      minLatency: null,
      maxLatency: null,
      note: 'Container may lack ICMP permissions. Ensure CAP_NET_RAW is enabled or run with --cap-add=NET_RAW'
    };
  }
};

// Endpoint to get Docker containers with caching
app.get('/api/docker/containers', async (req, res) => {
  try {
    // Check cache first
    const cached = getCacheData('dockerContainers');
    if (cached) {
      return res.json(cached);
    }

    const containers = await docker.listContainers({ all: true });
    const data = containers.map(c => {
      const name = c.Names[0]?.replace(/^\//, '') || 'unknown';
      const ports = c.Ports[0]?.PublicPort || c.Ports[0]?.PrivatePort || null;
      return {
        id: c.Id,
        name: name,
        state: c.State,
        status: c.Status,
        port: ports,
        image: c.Image
      };
    });

    setCacheData('dockerContainers', data);
    res.json(data);
  } catch (error) {
    console.error('Docker API Error:', error.message);
    res.status(500).json({ error: 'Upstream service error' });
  }
});

// Endpoint to get Tailscale devices with caching
app.get('/api/tailscale/devices', async (req, res) => {
  try {
    const cached = getCacheData('tailscaleDevices');
    if (cached) return res.json(cached);

    if (!tailscaleConfigured()) {
      return res.status(400).json({ error: 'Tailscale not configured' });
    }

    // OAuth client (never expires) or API key, see server/tailscale.js
    const response = await probe(`https://api.tailscale.com/api/v2/tailnet/${tailscaleTailnet()}/devices`, { Authorization: await tailscaleAuth.header() });
    if (response.status === 401 || response.status === 403) tailscaleAuth.invalidate();
    if (!response.ok) {
      const errorText = await response.text();
      console.error(`❌ Erreur Tailscale HTTP ${response.status}:`, errorText);
      return res.status(502).json({ error: `Tailscale API error ${response.status}` });
    }

    const data = await response.json();
    const devices = data.devices.map(peer => {
      const lastSeen = new Date(peer.lastSeen);
      const isOnline = (Date.now() - lastSeen.getTime()) < (10 * 60 * 1000);
      return {
        id: peer.id,
        name: peer.hostname,
        ip: peer.addresses?.[0] || 'N/A',
        os: peer.os || 'Unknown',
        status: isOnline ? 'online' : 'offline',
      };
    });
    setCacheData('tailscaleDevices', devices);
    res.json(devices);
  } catch (error) {
    console.error('Tailscale API error:', error.message);
    // Transient failure: keep showing the last known devices for up to 10 min
    const last = cache.tailscaleDevices;
    if (last.data && Date.now() - last.timestamp < 10 * 60 * 1000) return res.json(last.data);
    res.status(502).json({ error: 'Tailscale unreachable' });
  }
});

// ============= JELLYFIN API =============
// Endpoint to get Continue Watching items from Jellyfin
app.get('/api/jellyfin/movies', async (req, res) => {
  try {
    // Check cache first
    const cached = getCacheData('jellyfinMovies');
    if (cached) {
      return res.json(cached);
    }

    const jellyfinUrl = process.env.JELLYFIN_URL;
    const apiKey = process.env.JELLYFIN_API_KEY;
    const userId = process.env.JELLYFIN_USER_ID;

    if (!jellyfinUrl || !apiKey || !userId) {
      console.warn('⚠️ Jellyfin configuration missing');
      return res.status(400).json({ error: 'Jellyfin not configured' });
    }

    const fetchJson = async (url) => {
      const response = await fetchUpstream(url);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Jellyfin API Error ${response.status}: ${errorText}`);
      }
      return response.json();
    };

    const normalizeItem = (item) => {
      const playbackPositionTicks = item.UserData?.PlaybackPositionTicks || 0;
      const isEpisode = item.Type === 'Episode';
      const title = isEpisode && item.SeriesName ? item.SeriesName : item.Name;
      const imageItemId = item.SeriesId || item.ParentId || item.Id;
      const seasonNumber = item.ParentIndexNumber ?? item.SeasonNumber ?? null;
      const episodeNumber = item.IndexNumber ?? null;
      const episodeCode = (seasonNumber && episodeNumber)
        ? `S${String(seasonNumber).padStart(2, '0')}:E${String(episodeNumber).padStart(2, '0')}`
        : null;
      return {
        id: item.SeriesId || item.Id,
        title,
        episodeTitle: isEpisode ? item.Name : null,
        episodeCode,
        year: item.ProductionYear,
        poster: item.ImageTags?.Primary
          ? `/api/jellyfin/image/${imageItemId}`
          : null,
        playCount: item.UserData?.PlayCount || 0,
        lastPlayed: item.UserData?.LastPlayedDate || null,
        playbackPosition: playbackPositionTicks ? Math.round(playbackPositionTicks / 10000000) : 0,
        runtime: item.RunTimeTicks ? Math.round(item.RunTimeTicks / 10000000 / 60) : 0,
        duration: item.RunTimeTicks ? item.RunTimeTicks / 10000000 : 0,
        overview: item.Overview
      };
    };

    let items = [];

    try {
      const resumeData = await fetchJson(
        `${jellyfinUrl}/Users/${userId}/Items/Resume?api_key=${apiKey}&Limit=20&Fields=Overview,RunTimeTicks,UserData,SeriesId,SeriesName,ProductionYear,ImageTags,IndexNumber,ParentIndexNumber,SeasonNumber`
      );
      items = Array.isArray(resumeData.Items) ? resumeData.Items : [];
    } catch (error) {
      console.warn('⚠️ Jellyfin Resume endpoint failed, falling back:', error.message);
    }

    if (items.length === 0) {
      const libraries = await fetchJson(
        `${jellyfinUrl}/Users/${userId}/Items?api_key=${apiKey}&IncludeItemTypes=CollectionFolder`
      );
      const libraryIds = (libraries.Items || [])
        .filter((lib) => lib.Type === 'CollectionFolder')
        .map((lib) => lib.Id);

      const inProgressResponses = await Promise.all(
        libraryIds.map((libraryId) => fetchJson(
          `${jellyfinUrl}/Users/${userId}/Items?api_key=${apiKey}&ParentId=${libraryId}&Filters=IsInProgress&SortBy=DatePlayed&SortOrder=Descending&Limit=20&IncludeItemTypes=Episode,Movie`
        ))
      );

      items = inProgressResponses.flatMap((response) => response.Items || []);
    }

    const seen = new Set();
    const movies = items
      .filter((item) => item.Type !== 'CollectionFolder')
      .map(normalizeItem)
      .filter((item) => {
        if (!item.title || seen.has(item.id)) {
          return false;
        }
        seen.add(item.id);
        return true;
      })
      .slice(0, 10);

    setCacheData('jellyfinMovies', movies);
    res.json(movies);
  } catch (error) {
    console.error('Jellyfin API Error:', error.message);
    res.status(500).json({ error: 'Upstream service error' });
  }
});

// Image proxy: streams a Jellyfin poster without exposing JELLYFIN_API_KEY to clients
app.get('/api/jellyfin/image/:itemId', async (req, res) => {
  const { itemId } = req.params;
  const jellyfinUrl = process.env.JELLYFIN_URL?.replace(/\/$/, '');
  const apiKey = process.env.JELLYFIN_API_KEY;
  if (!jellyfinUrl || !apiKey) {
    return res.status(400).json({ error: 'Jellyfin not configured' });
  }
  // Jellyfin item IDs are 32-char hex GUIDs (optionally dashed) — reject anything else
  if (!/^[a-f0-9-]{32,36}$/i.test(itemId)) {
    return res.status(400).json({ error: 'Invalid item id' });
  }

  try {
    const response = await fetch(`${jellyfinUrl}/Items/${itemId}/Images/Primary?maxWidth=400`, {
      headers: { Authorization: `MediaBrowser Token="${apiKey}"` },
      signal: AbortSignal.timeout(8000)
    });
    // An image we don't forward still holds its connection to Jellyfin until read: release it
    if (!response.ok) {
      response.body?.cancel().catch(() => {});
      return res.status(response.status === 404 ? 404 : 502).end();
    }
    // Served from the dashboard's own origin: only raster images, never HTML or SVG (scriptable)
    const type = (response.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
    if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(type)) {
      response.body?.cancel().catch(() => {});
      return res.status(502).end();
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    res.set({
      'Content-Type': type,
      'Cache-Control': 'private, max-age=86400'
    });
    res.send(buffer);
  } catch (error) {
    console.error('Jellyfin image proxy error:', error.message);
    res.status(502).end();
  }
});

// ============= JELLYSEERR API =============
const jellyseerImageBase = 'https://image.tmdb.org/t/p/w342';

const getJellyseerConfig = () => ({
  url: process.env.JELLYSEERR_URL,
  apiKey: process.env.JELLYSEERR_API_KEY
});

const jellyseerRequest = async (path) => {
  const { url, apiKey } = getJellyseerConfig();
  if (!url || !apiKey) {
    return null;
  }
  const response = await fetchUpstream(`${url.replace(/\/$/, '')}${path}`, {
    headers: { 'X-Api-Key': apiKey }
  });
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Jellyseerr API Error ${response.status}: ${errorText}`);
  }
  return response.json();
};

const buildPoster = (posterPath) => posterPath ? `${jellyseerImageBase}${posterPath}` : null;

const fetchJellyseerDetails = async (mediaType, tmdbId) => {
  if (!tmdbId || !mediaType) {
    return null;
  }
  const endpoint = mediaType === 'tv'
    ? `/api/v1/tv/${tmdbId}`
    : `/api/v1/movie/${tmdbId}`;
  try {
    const data = await jellyseerRequest(endpoint);
    if (!data) {
      return null;
    }
    return {
      title: data.name || data.title || null,
      posterPath: data.posterPath || data.poster_path || null,
      year: data.firstAirDate || data.releaseDate || data.first_air_date || data.release_date || null
    };
  } catch (error) {
    console.warn('⚠️ Jellyseerr TMDB lookup failed:', error.message);
    return null;
  }
};

app.get('/api/jellyseer/requests', async (req, res) => {
  try {
    const cached = getCacheData('jellyseerRequests');
    if (cached) {
      return res.json(cached);
    }

    const data = await jellyseerRequest('/api/v1/request?take=10&skip=0&sort=added');
    if (!data) {
      return res.status(400).json({ error: 'Jellyseerr not configured' });
    }

    const jellyfinUserId = process.env.JELLYFIN_USER_ID;
    const jellyseerUserId = process.env.JELLYSEERR_USER_ID;
    const jellyseerBase = process.env.JELLYSEERR_URL?.replace(/\/$/, '');

    const requests = await Promise.all((data.results || []).map(async (item) => {
      const mediaType = (item.type || item.media?.mediaType || item.media?.type || '').toLowerCase();
      let title = item.media?.title || item.media?.name || item.title || item.name || null;
      let year = item.media?.releaseDate || item.media?.firstAirDate || null;
      let posterPath = item.media?.posterPath || item.posterPath || null;

      if (!title || !posterPath) {
        const tmdb = await fetchJellyseerDetails(mediaType, item.media?.tmdbId);
        if (tmdb) {
          title = title || tmdb.title;
          year = year || tmdb.year;
          posterPath = posterPath || tmdb.posterPath;
        }
      }

      // Build avatar URL from relative path
      const rawAvatar = item.requestedBy?.avatar || null;
      const avatar = rawAvatar
        ? (rawAvatar.startsWith('http') ? rawAvatar : `${jellyseerBase}${rawAvatar}`)
        : null;

      // Season numbers for TV requests
      const seasons = Array.isArray(item.seasons)
        ? item.seasons.map(s => s.seasonNumber).filter(n => n != null).sort((a, b) => a - b)
        : [];

      return {
        id: item.id,
        title,
        year: year ? new Date(year).getFullYear() : null,
        type: mediaType || null,
        requestStatus: item.status || null,       // 1=pending, 2=approved, 3=declined
        mediaStatus:   item.media?.status || null, // 3=processing, 4=partial, 5=available
        poster: buildPoster(posterPath),
        requestedBy: item.requestedBy?.displayName || item.requestedBy?.username || null,
        requestedByJellyfinId: item.requestedBy?.jellyfinUserId || null,
        requestedById: item.requestedBy?.id || null,
        avatar,
        seasons
      };
    }));

    const filteredRequests = requests.filter((item) => {
      if (jellyseerUserId) {
        return String(item.requestedById) === String(jellyseerUserId);
      }
      if (jellyfinUserId) {
        return item.requestedByJellyfinId === jellyfinUserId;
      }
      return true;
    });

    setCacheData('jellyseerRequests', filteredRequests);
    res.json(filteredRequests);
  } catch (error) {
    console.error('Jellyseerr requests error:', error.message);
    res.status(500).json({ error: 'Upstream service error' });
  }
});

app.get('/api/jellyseer/recently-added', async (req, res) => {
  try {
    const cached = getCacheData('jellyseerRecentlyAdded');
    if (cached) {
      return res.json(cached);
    }

    const data = await jellyseerRequest('/api/v1/media?take=12&skip=0&sort=added');
    if (!data) {
      return res.status(400).json({ error: 'Jellyseerr not configured' });
    }

    const items = await Promise.all((data.results || []).map(async (item) => {
      const mediaType = (item.mediaType || item.type || '').toLowerCase();
      let title = item.title || item.name || null;
      let year = item.releaseDate || item.firstAirDate || null;
      let posterPath = item.posterPath || null;

      if (!title || !posterPath) {
        const tmdb = await fetchJellyseerDetails(mediaType, item.tmdbId);
        if (tmdb) {
          title = title || tmdb.title;
          year = year || tmdb.year;
          posterPath = posterPath || tmdb.posterPath;
        }
      }

      return {
        id: item.id,
        title,
        year: year ? new Date(year).getFullYear() : null,
        type: mediaType || null,
        poster: buildPoster(posterPath),
        mediaStatus: item.status || null  // 4=partially_available, 5=available
      };
    }));

    const availableItems = items.filter((item) => {
      return item.type === 'tv' || item.type === 'movie';
    });

    setCacheData('jellyseerRecentlyAdded', availableItems);
    res.json(availableItems);
  } catch (error) {
    console.error('Jellyseerr recently added error:', error.message);
    res.status(500).json({ error: 'Upstream service error' });
  }
});

// ============= SERVICES UPDATE STATUS =============
// Endpoint to get update status for Sonarr/Radarr/Prowlarr
app.get('/api/services/updates', async (req, res) => {
  try {
    const cached = getCacheData('serviceUpdates');
    if (cached) {
      return res.json(cached);
    }

    const services = [
      { key: 'sonarr',      url: process.env.SONARR_URL,    apiKey: process.env.SONARR_API_KEY,    type: 'arr' },
      { key: 'radarr',      url: process.env.RADARR_URL,    apiKey: process.env.RADARR_API_KEY,    type: 'arr' },
      { key: 'prowlarr',    url: process.env.PROWLARR_URL,  apiKey: process.env.PROWLARR_API_KEY,  type: 'arr' },
      { key: 'jellyfin',    url: process.env.JELLYFIN_URL,  apiKey: process.env.JELLYFIN_API_KEY,  type: 'jellyfin' }
    ];

    // *Arr apps (Sonarr/Radarr/Prowlarr) update check
    // The /update endpoint returns version history; only items with installable:true are pending updates
    const fetchArrUpdateStatus = async ({ url, apiKey }) => {
      if (!url || !apiKey) return null;
      for (const endpoint of ['api/v3/update', 'api/v1/update']) {
        try {
          const response = await fetchUpstream(`${url.replace(/\/$/, '')}/${endpoint}`, {
            headers: { 'X-Api-Key': apiKey }
          });
          if (!response.ok) continue;
          const data = await response.json();
          if (Array.isArray(data)) {
            return data.some((item) => item && item.installable === true);
          }
          return false;
        } catch (_) { /* try next */ }
      }
      return null;
    };

    // Jellyfin update check: compare running version with latest GitHub release
    const fetchJellyfinUpdateStatus = async ({ url, apiKey }) => {
      if (!url || !apiKey) return null;
      try {
        const [infoRes, ghRes] = await Promise.all([
          fetchUpstream(`${url.replace(/\/$/, '')}/System/Info`, {
            headers: { Authorization: `MediaBrowser Token="${apiKey}"` }
          }),
          fetchUpstream('https://api.github.com/repos/jellyfin/jellyfin/releases/latest', {
            headers: { Accept: 'application/vnd.github+json' }
          })
        ]);
        if (!infoRes.ok || !ghRes.ok) return null;
        const info = await infoRes.json();
        const gh   = await ghRes.json();
        const current = (info.Version || '').replace(/^v/, '');
        const latest  = (gh.tag_name  || '').replace(/^v/, '');
        if (!current || !latest) return null;
        // Simple semver comparison: split on '.' and compare each part
        const toNum = (v) => v.split('.').map(Number);
        const [ca, cb, cc] = toNum(current);
        const [la, lb, lc] = toNum(latest);
        return la > ca || (la === ca && lb > cb) || (la === ca && lb === cb && lc > cc);
      } catch (_) {
        return null;
      }
    };

    const fetchUpdateStatus = async (service) => {
      if (service.type === 'jellyfin') return fetchJellyfinUpdateStatus(service);
      return fetchArrUpdateStatus(service);
    };

    // In parallel: one slow service must not add up to the others' time
    const statuses = await Promise.all(services.map(fetchUpdateStatus));
    const results = Object.fromEntries(services.map((svc, i) => [svc.key, { updateAvailable: statuses[i] }]));

    setCacheData('serviceUpdates', results);
    res.json(results);
  } catch (error) {
    console.error('Service update check error:', error.message);
    res.status(500).json({ error: 'Upstream service error' });
  }
});

// ============= NETWORK MONITORING =============
// Endpoint for Orange CI latency testing
app.get('/api/network/orange-ping', async (req, res) => {
  try {
    // Check cache first
    const cached = getCacheData('orangePing');
    if (cached) {
      return res.json(cached);
    }

    // Use custom servers if provided, otherwise default to public DNS
    const serversToTest = CUSTOM_SERVERS || NETWORK_SERVERS;
    const results = {};
    
    for (const [key, config] of Object.entries(serversToTest)) {
      console.log(`🔍 Pinging ${config.label || key} (${config.host})...`);
      results[config.alias] = {
        name: config.label || key,
        host: config.host,
        timestamp: new Date().toISOString(),
        ...(await pingHost(config.host))
      };
    }

    setCacheData('orangePing', results);
    res.json(results);
  } catch (error) {
    console.error('Network Ping Error:', error.message);
    res.status(500).json({ error: 'Upstream service error' });
  }
});

// Get all network metrics at once
app.get('/api/network/metrics', async (req, res) => {
  try {
    const orangeData = getCacheData('orangePing') || {};
    res.json({
      timestamp: new Date().toISOString(),
      orange: orangeData
    });
  } catch (error) {
    console.error('Network Metrics Error:', error.message);
    res.status(500).json({ error: 'Upstream service error' });
  }
});

// Speed test against Orange servers
// Speed test using the official Ookla Speedtest CLI (same engine as speedtest.net)
// A speedtest saturates the line for ~30 s: one at a time, at most one every 2 min
const SPEEDTEST_COOLDOWN_MS = 2 * 60 * 1000;
let speedtestRunning = false;
let lastSpeedtestAt = 0;

app.post('/api/network/orange-speed-test', async (req, res) => {
  if (speedtestRunning) return res.status(429).json({ error: 'A speed test is already running' });
  const wait = lastSpeedtestAt + SPEEDTEST_COOLDOWN_MS - Date.now();
  if (wait > 0) return res.status(429).json({ error: `Retry in ${Math.ceil(wait / 1000)} s` });
  speedtestRunning = true;
  lastSpeedtestAt = Date.now();
  try {
    console.log('📊 Launching official Ookla speedtest (~20-30s)…');

    // --accept-license --accept-gdpr required for non-interactive use
    // --format=json gives machine-readable output
    const { stdout } = await execFileAsync(
      'speedtest', ['--format=json', '--accept-license', '--accept-gdpr'],
      { timeout: 90000 }
    );
    const r = JSON.parse(stdout);

    // Official CLI returns bandwidth in bytes/sec → convert to Mbps
    const downloadMbps = Math.round((r.download?.bandwidth || 0) * 8 / 1_000_000);
    const uploadMbps   = Math.round((r.upload?.bandwidth   || 0) * 8 / 1_000_000);
    const latencyMs    = Math.round(r.ping?.latency || 0);
    const serverName   = `${r.server?.name || ''}, ${r.server?.location || ''}`.trim().replace(/^,\s*/, '');

    console.log(`✅ Speedtest done: ↓${downloadMbps} Mbps ↑${uploadMbps} Mbps on ${serverName}`);

    res.json({
      'speedtest': {
        name:      serverName,
        host:      r.server?.host || '',
        timestamp: r.timestamp || new Date().toISOString(),
        success:   true,
        latency:   latencyMs,
        download:  downloadMbps,
        upload:    uploadMbps,
        isp:       r.isp || '',
        resultUrl: r.result?.url || null,
        method:    'ookla-official'
      }
    });
  } catch (error) {
    console.error('Speed test error:', error.message);
    res.status(500).json({ error: 'Speed test failed. Check network connection.' });
  } finally {
    speedtestRunning = false;
  }
});

// ============= QBITTORRENT API =============
// Session cookie is auth state (not data), kept outside main cache.
// Stored as the full "name=value" pair: qBittorrent < 5 names it SID, 5.x names it QBT_SID_<port>.
let qbtSid = null;
// After a failed login, wait before retrying: qBittorrent bans IPs after repeated failures
const QBT_LOGIN_BACKOFF_MS = 5 * 60 * 1000;
let qbtLoginBlockedUntil = 0;

const formatSpeed = (bps) => {
  if (!bps || bps === 0) return '0 KB/s';
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(2)} MB/s`;
};

const qbtLogin = async () => {
  const url = process.env.QBITTORRENT_URL?.replace(/\/$/, '');
  const username = process.env.QBITTORRENT_USERNAME;
  const password = process.env.QBITTORRENT_PASSWORD;
  if (!url || !username || !password) return null;
  if (Date.now() < qbtLoginBlockedUntil) return null;

  const res = await fetchUpstream(`${url}/api/v2/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}`
  });
  const setCookie = res.headers.get('set-cookie') || '';
  const match = setCookie.match(/(?:^|[\s,])((?:QBT_)?SID(?:_\d+)?=[^;]+)/);
  if (!match) {
    qbtLoginBlockedUntil = Date.now() + QBT_LOGIN_BACKOFF_MS;
    console.warn(`⚠️  qBittorrent login failed (HTTP ${res.status}) — retrying in ${QBT_LOGIN_BACKOFF_MS / 60000} min`);
    return null;
  }
  return match[1];
};

const qbtFetch = async (path) => {
  const url = process.env.QBITTORRENT_URL?.replace(/\/$/, '');
  if (!qbtSid) qbtSid = await qbtLogin();
  if (!qbtSid) return null;

  let res = await fetchUpstream(`${url}${path}`, { headers: { Cookie: qbtSid } });

  // Session expired — re-login once (qBittorrent answers 403, or 401 in recent versions)
  if (res.status === 401 || res.status === 403) {
    qbtSid = await qbtLogin();
    if (!qbtSid) return null;
    res = await fetchUpstream(`${url}${path}`, { headers: { Cookie: qbtSid } });
  }

  return res.ok ? res.json() : null;
};

app.get('/api/qbittorrent/stats', async (req, res) => {
  try {
    const cached = getCacheData('qbittorrentStats');
    if (cached) return res.json(cached);
    if (!process.env.QBITTORRENT_URL) {
      return res.status(400).json({ error: 'QBITTORRENT_URL not configured' });
    }

    const [transfer, torrents] = await Promise.all([
      qbtFetch('/api/v2/transfer/info'),
      qbtFetch('/api/v2/torrents/info?filter=active')
    ]);

    if (!transfer) return res.status(502).json({ error: 'qBittorrent unreachable' });

    const data = {
      active:   Array.isArray(torrents) ? torrents.length : 0,
      dlSpeed:  formatSpeed(transfer.dl_info_speed),
      ulSpeed:  formatSpeed(transfer.up_info_speed),
      dlRaw:    transfer.dl_info_speed,
      ulRaw:    transfer.up_info_speed
    };

    setCacheData('qbittorrentStats', data);
    res.json(data);
  } catch (error) {
    console.error('qBittorrent API error:', error.message);
    res.status(500).json({ error: 'Upstream service error' });
  }
});

// ============= WEATHER API =============
app.get('/api/weather', async (req, res) => {
  try {
    const cached = getCacheData('weather');
    if (cached) return res.json(cached);

    const apiKey = process.env.OPENWEATHER_API_KEY;
    if (!apiKey) {
      return res.status(400).json({ error: 'OPENWEATHER_API_KEY not configured' });
    }

    // Prefer city name if set, otherwise use coordinates
    const cityName = process.env.WEATHER_CITY || '';
    const lat = process.env.WEATHER_LAT || '5.3600';
    const lon = process.env.WEATHER_LON || '-4.0083';

    const query = cityName
      ? `q=${encodeURIComponent(cityName)}`
      : `lat=${lat}&lon=${lon}`;

    const url = `https://api.openweathermap.org/data/2.5/weather?${query}&appid=${apiKey}&units=metric&lang=fr`;

    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(`OpenWeatherMap ${response.status}: ${err.message || response.statusText}`);
    }

    const json = await response.json();

    const data = {
      city:        json.name,
      country:     json.sys?.country || '',
      temperature: Math.round(json.main.temp),
      feelsLike:   Math.round(json.main.feels_like),
      humidity:    json.main.humidity,
      description: json.weather?.[0]?.description || '',
      weatherId:   json.weather?.[0]?.id || 800,
      icon:        json.weather?.[0]?.icon || '01d',
      windSpeed:   Math.round(json.wind?.speed ?? 0),
      updatedAt:   new Date().toISOString()
    };

    setCacheData('weather', data);
    res.json(data);
  } catch (error) {
    console.error('Weather API error:', error.message);
    res.status(500).json({ error: 'Upstream service error' });
  }
});

// ============= SYSTEM RESOURCES =============
// Measure real CPU usage over a 200ms sample window
const getCpuUsage = () => new Promise((resolve) => {
  const start = os.cpus().map(cpu => ({ ...cpu.times }));
  setTimeout(() => {
    const end = os.cpus().map(cpu => cpu.times);
    let totalDiff = 0;
    let idleDiff = 0;
    start.forEach((s, i) => {
      const e = end[i];
      const total = Object.keys(e).reduce((sum, k) => sum + e[k] - s[k], 0);
      totalDiff += total;
      idleDiff += e.idle - s.idle;
    });
    resolve(totalDiff > 0 ? Math.round(100 - (100 * idleDiff / totalDiff)) : 0);
  }, 200);
});

app.get('/api/system/resources', async (req, res) => {
  try {
    const cached = getCacheData('systemResources');
    if (cached) return res.json(cached);

    const totalMem = os.totalmem();
    const freeMem  = os.freemem();
    const usedMem  = totalMem - freeMem;
    const ram = {
      percent: Math.round(usedMem / totalMem * 100),
      usedGb:  +(usedMem  / 1073741824).toFixed(1),
      totalGb: +(totalMem / 1073741824).toFixed(1)
    };

    const swap = await readFile('/proc/meminfo', 'utf8').then(parseSwap).catch((err) => {
      console.warn(`⚠️  Swap illisible — ${err.message}`);
      return null;
    });

    const cpu = await getCpuUsage();

    // Support multiple disk paths via DISK_PATHS=/host_root,/mnt/Data
    const rawPaths = process.env.DISK_PATHS || process.env.DISK_PATH || '/';
    const diskPaths = rawPaths.split(',').map(p => p.trim()).filter(Boolean);

    const disks = await Promise.all(diskPaths.map(async (diskPath) => {
      try {
        // -P POSIX format works on both GNU coreutils and BusyBox (Alpine)
        // Fields: filesystem 1K-blocks used available use% mountpoint
        const { stdout } = await execFileAsync('df', ['-P', diskPath], { timeout: 3000 });
        const parts = stdout.trim().split('\n').pop().split(/\s+/);
        const totalKb = parseInt(parts[1], 10) || 0;
        const usedKb  = parseInt(parts[2], 10) || 0;
        const percent = parseInt((parts[4] || '0').replace('%', ''), 10) || 0;
        return {
          path:    diskPath,
          label:   diskPath === '/host_root' ? '/' : diskPath,
          percent,
          usedGb:  +(usedKb  / 1048576).toFixed(1),
          totalGb: +(totalKb / 1048576).toFixed(1)
        };
      } catch (_) {
        return { path: diskPath, label: diskPath === '/host_root' ? '/' : diskPath, percent: 0, usedGb: 0, totalGb: 0 };
      }
    }));

    // Real host OS from mounted /host_root (/ is bind-mounted as /host_root in docker-compose)
    let hostOS = process.env.HOST_OS || null;
    if (!hostOS) {
      try {
        const osRelease = await readFile('/host_root/etc/os-release', 'utf8');
        hostOS = osRelease.match(/^PRETTY_NAME="?([^"\n]*)"?/m)?.[1] || os.type();
      } catch (_) { hostOS = os.type(); }
    }

    // Real host uptime from /proc/uptime (seconds since boot)
    let uptime = null;
    try {
      const secs = parseFloat((await readFile('/proc/uptime', 'utf8')).split(' ')[0]);
      const d = Math.floor(secs / 86400);
      const h = Math.floor((secs % 86400) / 3600);
      const m = Math.floor((secs % 3600) / 60);
      uptime = d > 0 ? `${d}j ${h}h ${m}m` : h > 0 ? `${h}h ${m}m` : `${m}m`;
    } catch (_) { /* uptime stays null */ }

    const data = { cpu, ram, swap, disks, os: hostOS, uptime };
    setCacheData('systemResources', data);
    res.json(data);
  } catch (error) {
    console.error('System resources error:', error.message);
    res.status(500).json({ error: 'Upstream service error' });
  }
});

// ============= GMAIL API =============
// Parse GMAIL_ACCOUNTS env: "email:label:refreshToken,email2:label2:refreshToken2"
// The refresh token may contain colons so we only split on the first two.
const parseGmailAccounts = () => {
  if (!process.env.GMAIL_ACCOUNTS) return [];
  return process.env.GMAIL_ACCOUNTS.split(',').flatMap((entry) => {
    const trimmed = entry.trim();
    if (!trimmed) return [];
    const firstColon = trimmed.indexOf(':');
    const secondColon = trimmed.indexOf(':', firstColon + 1);
    const email = firstColon === -1 ? trimmed : trimmed.slice(0, firstColon);
    const label = firstColon === -1 ? 'Inbox'
      : secondColon === -1 ? trimmed.slice(firstColon + 1)
      : trimmed.slice(firstColon + 1, secondColon);
    const refreshToken = secondColon === -1 ? null : trimmed.slice(secondColon + 1) || null;
    return email ? [{ email, label: label || 'Inbox', refreshToken }] : [];
  });
};

// Build an authenticated Gmail client for one account's refresh token.
const makeGmailClient = (refreshToken) => {
  const clientId = process.env.GMAIL_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GMAIL_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret || !refreshToken) return null;
  const auth = new google.auth.OAuth2(clientId, clientSecret);
  auth.setCredentials({ refresh_token: refreshToken });
  return google.gmail({ version: 'v1', auth });
};

// Revoked / expired refresh token: only a new token (scripts/gmail-auth.cjs) fixes it
const isGmailAuthError = (err) =>
  err.response?.data?.error === 'invalid_grant' || err.response?.status === 401 || /invalid_grant/.test(err.message);

// Fetch unread count for a single account (one retry on transient errors).
const fetchUnreadCount = async (gmailClient, email) => {
  try {
    return await withRetry(async () => {
      // googleapis would otherwise wait indefinitely when Google is unreachable
      const response = await withTimeout(gmailClient.users.labels.get({ userId: 'me', id: 'INBOX' }), 10000);
      return response.data.messagesUnread ?? 0;
    }, { isPermanent: isGmailAuthError });
  } catch (err) {
    console.error(`Gmail unread fetch failed for ${email}:`, err.message);
    throw err;
  }
};

// Last successful count per account, served during network blips (server/inbox-health.js)
const inboxHealth = createInboxHealth();

app.get('/api/gmail/inboxes', async (req, res) => {
  try {
    const cached = getCacheData('gmailInboxes');
    if (cached) return res.json(cached);

    const accounts = parseGmailAccounts();

    if (accounts.length === 0) {
      return res.status(400).json({ error: 'Gmail not configured' });
    }

    const results = await Promise.all(accounts.map(async ({ email, label, refreshToken }) => {
      const gmailClient = makeGmailClient(refreshToken);
      if (!gmailClient) {
        return { email, label, count: 0, configured: false, status: 'expired' };
      }
      try {
        return { email, label, configured: true, ...inboxHealth.ok(email, await fetchUnreadCount(gmailClient, email)) };
      } catch (err) {
        if (isGmailAuthError(err)) {
          return { email, label, count: 0, configured: false, status: 'expired' };
        }
        // Network blip: keep the last known count rather than "disconnected"
        return { email, label, configured: true, ...inboxHealth.failed(email) };
      }
    }));

    setCacheData('gmailInboxes', results);
    res.json(results);
  } catch (error) {
    console.error('Gmail API Error:', error.message);
    res.status(500).json({ error: 'Upstream service error' });
  }
});

// ============= SPOTIFY =============
// Authorization-code flow: scripts/spotify-auth.cjs stores a refresh token in
// .env; access tokens (1 h) are minted from it and cached in memory.
let spotifyToken = { value: null, expiresAt: 0 };

const spotifyConfigured = () =>
  Boolean(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET && process.env.SPOTIFY_REFRESH_TOKEN);

const spotifyAccessToken = async () => {
  if (spotifyToken.value && Date.now() < spotifyToken.expiresAt - 60000) return spotifyToken.value;
  const basic = Buffer.from(`${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`).toString('base64');
  const r = await withRetry(() => fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: process.env.SPOTIFY_REFRESH_TOKEN }),
    signal: AbortSignal.timeout(10000)
  }));
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`Spotify token: ${data.error || r.status}`), { auth: r.status === 400 || r.status === 401 });
  spotifyToken = { value: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
  return spotifyToken.value;
};

const spotifyApi = async (path, init = {}) => {
  const token = await spotifyAccessToken();
  return withRetry(() => fetch(`https://api.spotify.com/v1${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...init.headers },
    signal: AbortSignal.timeout(10000)
  }));
};

// Album covers come largest first (640, 300, 64 px)
const toSpotifyTrack = (item) => {
  if (!item) return null;
  const images = item.album?.images || item.images || [];
  return {
    id: item.id,
    title: item.name,
    artists: (item.artists || item.show && [item.show] || []).map((a) => a.name).join(', '),
    album: item.album?.name || item.show?.name || null,
    image: images[1]?.url || images[0]?.url || null,   // ~300 px, for thumbnails
    imageLarge: images[0]?.url || null,                 // 640 px, for full-tile backgrounds
    url: item.external_urls?.spotify || null,
    durationMs: item.duration_ms || 0
  };
};

app.get('/api/spotify/now-playing', async (req, res) => {
  try {
    const cached = getCacheData('spotify');
    if (cached) return res.json(cached);
    if (!spotifyConfigured()) return res.status(400).json({ error: 'Spotify not configured' });

    const [playerRes, recentRes] = await Promise.all([
      spotifyApi('/me/player?additional_types=episode'),
      spotifyApi('/me/player/recently-played?limit=12')
    ]);

    // 204 = no active device
    const player = playerRes.status === 200 ? await playerRes.json() : null;
    const recent = recentRes.ok ? await recentRes.json() : { items: [] };

    const seen = new Set();
    const data = {
      isPlaying: Boolean(player?.is_playing),
      progressMs: player?.progress_ms ?? 0,
      track: toSpotifyTrack(player?.item),
      device: player?.device ? { name: player.device.name, type: player.device.type, volume: player.device.volume_percent } : null,
      recent: (recent.items || [])
        .filter(({ track }) => track && !seen.has(track.id) && seen.add(track.id))
        .slice(0, 8)
        .map(({ track, played_at }) => ({ ...toSpotifyTrack(track), playedAt: played_at }))
    };

    setCacheData('spotify', data);
    res.json(data);
  } catch (error) {
    console.error('Spotify API error:', error.message);
    res.status(502).json({ error: error.auth ? 'Spotify token rejected' : 'Spotify unreachable' });
  }
});

// Playback controls (Spotify Premium only)
const SPOTIFY_ACTIONS = {
  play:     { method: 'PUT',  path: '/me/player/play' },
  pause:    { method: 'PUT',  path: '/me/player/pause' },
  next:     { method: 'POST', path: '/me/player/next' },
  previous: { method: 'POST', path: '/me/player/previous' }
};

app.post('/api/spotify/player/:action', async (req, res) => {
  // Own keys only: "constructor" or "toString" would otherwise come from Object.prototype
  const action = Object.hasOwn(SPOTIFY_ACTIONS, req.params.action) ? SPOTIFY_ACTIONS[req.params.action] : null;
  if (!action) return res.status(404).json({ error: 'Unknown action' });
  if (!spotifyConfigured()) return res.status(400).json({ error: 'Spotify not configured' });
  try {
    const r = await spotifyApi(action.path, { method: action.method });
    cache.spotify.timestamp = 0; // show the new state on the next poll
    if (r.ok) return res.json({ ok: true });
    if (r.status === 403) return res.status(403).json({ error: 'premium' });
    if (r.status === 404) return res.status(409).json({ error: 'no-device' });
    res.status(502).json({ error: `Spotify HTTP ${r.status}` });
  } catch (error) {
    console.error('Spotify control error:', error.message);
    res.status(502).json({ error: 'Spotify unreachable' });
  }
});

// ============= TECH WATCH (Veille) =============
// "Me concerne": security advisories of the software running here (server/stack-security.js).
// Seerr and Portainer images carry no version, Jellyfin's label is wrong: their own public
// status API tells it.
const PORTAINER_URL = process.env.PORTAINER_URL || 'http://host.docker.internal:9000';
const envUrl = (name) => {
  const url = process.env[name]?.replace(/\/$/, '');
  if (!url) throw new Error(`${name} non configurée`);
  return url;
};
const statusJson = async (url) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};
const stackSecurity = createStackSecurity({
  listContainers: () => docker.listContainers(),
  versionProbes: {
    // Seerr keeps Jellyseerr's API (JELLYSEERR_URL: the same service, renamed in 2026)
    'seerr-team/seerr': { ask: async () => (await statusJson(`${envUrl('JELLYSEERR_URL')}/api/v1/status`)).version },
    'portainer/portainer': { ask: async () => (await statusJson(`${PORTAINER_URL}/api/system/status`)).Version },
    'jellyfin/jellyfin': { ask: async () => (await statusJson(`${envUrl('JELLYFIN_URL')}/System/Info/Public`)).Version, always: true }
  }
});
// News items naming one of these programs are tagged, and listed under "Me concerne"
watchRoutes(app, { dataDir: DATA_DIR, vaultDir: process.env.OBSIDIAN_VEILLE_DIR || null, matchSoftware: () => stackSecurity.matcher() });

app.get('/api/watch/stack', async (req, res) => {
  try {
    res.json(await stackSecurity.get());
  } catch (err) {
    // Only the Docker inventory can fail here: GitHub failures are handled per project
    console.error('Me concerne :', err.message);
    res.status(502).json({ error: 'Docker unreachable' });
  }
});
// Local summary model: load it now so the first "Envoyer vers Obsidian" doesn't wait for it
setTimeout(() => void warmUpLocalModel(), 10_000).unref();

// ============= SYSTEM STATUS =============
// Checks active state of Docker, Tailscale and Real-Debrid
app.get('/api/system/status', async (req, res) => {
  const cached = getCacheData('systemStatus');
  if (cached) return res.json(cached);

  const results = {};

  // Docker — can we reach the socket and list containers?
  try {
    const list = await docker.listContainers({ all: true });
    results.docker = {
      active: true,
      running: list.filter(c => c.State === 'running').length,
      total: list.length
    };
  } catch (_) {
    results.docker = { active: false, running: 0, total: 0 };
  }

  // Tailscale Cloud API and Real-Debrid /user, in parallel, each with retry +
  // grace period (see settleHealth) so a single slow request doesn't flag an outage
  const rdKey     = process.env.REAL_DEBRID_API_KEY;
  const notConfigured = { active: false, configured: false };

  // A refused OAuth client is a credentials problem, reported at once like a rejected key
  const checkTailscale = async () => {
    let authorization;
    try {
      authorization = await tailscaleAuth.header();
    } catch (err) {
      return settleHealth('Tailscale', { ok: false, authError: err instanceof TailscaleAuthError, reason: err.message });
    }
    const health = await checkUpstream('Tailscale', `https://api.tailscale.com/api/v2/tailnet/${tailscaleTailnet()}/devices`, { Authorization: authorization });
    if (health.reason === 'auth') tailscaleAuth.invalidate();
    return health;
  };

  const [tailscale, realDebrid] = await Promise.all([
    tailscaleConfigured() ? checkTailscale() : notConfigured,
    rdKey
      ? checkUpstream('Real-Debrid', 'https://api.real-debrid.com/rest/1.0/user', { Authorization: `Bearer ${rdKey}` })
      : notConfigured
  ]);
  results.tailscale = tailscale;
  results.realDebrid = realDebrid;

  setCacheData('systemStatus', results);
  res.json(results);
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// ── Frontend: static build + SPA fallback (same origin as the API — no CORS) ──
app.use(express.static(DIST_DIR, {
  index: false,
  setHeaders: (res, filePath) => {
    // Vite fingerprints /assets/*, so they can be cached forever
    if (filePath.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  }
}));
app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(DIST_DIR, 'index.html'), (err) => err && next());
});

// ── Global 404 + error handlers (must be last) ────────────────────────────────
app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, _req, res, _next) => {
  console.error('Unhandled error:', err.message);
  res.status(500).json({ error: 'Internal server error' });
});

// Graceful shutdown
const server = createServer(app);

const PORT = process.env.API_PORT || 3001;
const HOST = process.env.API_HOST || '0.0.0.0';

server.listen(PORT, HOST, () => {
  console.log(`
╔════════════════════════════════════════════╗
║  🚀 Dashboard API Server Started           ║
╠════════════════════════════════════════════╣
║  🌐 Host: ${HOST}:${PORT}${' '.repeat(Math.max(0, 28 - `${HOST}:${PORT}`.length))}║
║  🐳 Docker: ${process.env.DOCKER_SOCK || '/var/run/docker.sock'}${' '.repeat(Math.max(0, 20 - (process.env.DOCKER_SOCK || '/var/run/docker.sock').length))}║
║  🔄 Cache TTL: ${cache.dockerContainers.ttl}ms             ║
║  ⏱️  Network: ${cache.orangePing.ttl}ms             ║
╚════════════════════════════════════════════╝
  `);
  // Push alerts to the phone (ntfy), from the same API the page uses — off without NTFY_URL
  // Daily copy of the Veille's state out of the Docker volume — off without BACKUP_DIR
  const backup = startDailyBackup({ dataDir: DATA_DIR });
  startAlertMonitor({ apiBase: `http://127.0.0.1:${PORT}/api`, cookie: internalSessionCookie, dataDir: DATA_DIR, backupStatus: () => backup?.status() ?? null });
});

process.on('SIGTERM', () => {
  console.log('📛 SIGTERM received, gracefully shutting down...');
  server.close(() => {
    console.log('✓ Server closed');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('📛 SIGINT received, gracefully shutting down...');
  server.close(() => {
    console.log('✓ Server closed');
    process.exit(0);
  });
});