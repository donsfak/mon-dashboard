# MEDIAHUB Dashboard

Personal media-center and home-server monitoring dashboard.  
Built with **React 19 + TypeScript + Vite** on the frontend and **Express 5** on the backend, deployed via Docker Compose.

**Live at** → `http://100.70.128.90:3000` (Tailscale VPN)

---

## Features

### Sidebar
| Widget | Data source |
|---|---|
| Clock | Browser `Date` — updates every second |
| Calendar | Browser `Date` — highlights today |
| Weather | OpenWeatherMap API — city, temperature, feels-like, humidity, wind, condition icon |
| Internet speed | Official Ookla Speedtest CLI (`speedtest --format=json`) — persisted in `localStorage` |
| Orange CI | Network latency to Google DNS + Cloudflare DNS — refreshes every 30 s |
| Gmail | Gmail API via OAuth 2.0 — unread count, refreshes every 2 min |
| Jellyfin | "Continue watching" with playback progress — refreshes every 60 s |

### Main content
| Section | Data source |
|---|---|
| System resources | Live CPU (200 ms sample), RAM, dual-disk usage via `/proc` + `df` |
| Multimedia center | Jellyseerr · Radarr · Sonarr · Prowlarr · RDT Client · Jellyfin · qBittorrent — **real update checks** per service |
| Seerr | Recently added (with availability indicator) + recent requests (with seasons, requester avatar, French status) |
| Infrastructure status | Docker (running/total) · Tailscale VPN · Real-Debrid — **all live**, checked every 60 s |
| System info | Live host OS (from `/host_root/etc/os-release`) + uptime (from `/proc/uptime`) |
| Docker containers | 2-column grid, live from Docker socket |
| Tailscale network | Device list from Tailscale Cloud API |

---

## Stack

| Layer | Tech |
|---|---|
| Frontend | React 19, TypeScript, Vite 8, Tailwind CSS, Framer Motion, Lucide React |
| Backend | Express 5, Node.js 20 |
| Security | Helmet, express-rate-limit, non-root container, `no-new-privileges`, dropped capabilities |
| Container | Docker + Docker Compose (multi-stage build) |

---

## Quick start

```bash
git clone https://github.com/donsfak/mon-dashboard.git
cd mon-dashboard
cp .env.example .env
# Edit .env with your keys (see Configuration below)
docker compose up -d --build
```

Dashboard + API → `http://localhost:3000` (set a password first — see **Security**)

---

## Configuration

All settings live in `.env`. See `.env.example` for the full reference.

```env
# ── Jellyfin ───────────────────────────────────────────────
JELLYFIN_URL=http://your-ip:8096
JELLYFIN_API_KEY=
JELLYFIN_USER_ID=

# ── Jellyseerr ─────────────────────────────────────────────
JELLYSEERR_URL=http://your-ip:5055
JELLYSEERR_API_KEY=

# ── Arr stack (update checks) ──────────────────────────────
SONARR_URL=http://your-ip:8989
SONARR_API_KEY=
RADARR_URL=http://your-ip:7878
RADARR_API_KEY=
PROWLARR_URL=http://your-ip:9696
PROWLARR_API_KEY=

# ── qBittorrent (live stats) ───────────────────────────────
QBITTORRENT_URL=http://host.docker.internal:8090
QBITTORRENT_USERNAME=
QBITTORRENT_PASSWORD=

# ── Tailscale ──────────────────────────────────────────────
TAILSCALE_API_KEY=tskey-api-xxxx
TAILSCALE_TAILNET=your-tailnet

# ── Weather (OpenWeatherMap) ───────────────────────────────
OPENWEATHER_API_KEY=
WEATHER_CITY=Abobo,CI

# ── Gmail OAuth ────────────────────────────────────────────
# Format: email:label:refresh_token
GMAIL_ACCOUNTS=you@gmail.com:Inbox:your-refresh-token
GMAIL_OAUTH_CLIENT_ID=
GMAIL_OAUTH_CLIENT_SECRET=

# ── Real-Debrid ────────────────────────────────────────────
REAL_DEBRID_API_KEY=

# ── Disks to monitor ───────────────────────────────────────
DISK_PATHS=/host_root,/mnt/Data
```

---

## Gmail OAuth setup

```bash
# 1. Set GMAIL_OAUTH_CLIENT_ID and GMAIL_OAUTH_CLIENT_SECRET in .env
# 2. Run the token generator (loopback flow — no code to copy/paste)
node scripts/gmail-auth.cjs
# 3. Open the printed URL on this machine and authorize
#    → the refresh token is written into GMAIL_ACCOUNTS in .env automatically
# 4. docker compose up -d --force-recreate
```

> The Google Cloud OAuth app must be in **Testing** mode with your email added as a test user.
> Use a **Desktop app** OAuth client (loopback redirects work on any port). With a *Web application*
> client, add `http://127.0.0.1:53682` to its Authorized redirect URIs.

---

## API endpoints

| Endpoint | Description | Cache TTL |
|---|---|---|
| `GET /api/docker/containers` | Live container list via Docker socket | 10 s |
| `GET /api/tailscale/devices` | VPN device list (Tailscale Cloud API) | 30 s |
| `GET /api/jellyfin/movies` | Continue-watching items | 60 s |
| `GET /api/jellyfin/image/:id` | Poster proxy (keeps the Jellyfin API key server-side) | 1 day (browser) |
| `GET /api/jellyseer/requests` | Media requests with seasons + status | 60 s |
| `GET /api/jellyseer/recently-added` | Recently added media with availability | 60 s |
| `GET /api/services/updates` | Update check — Sonarr/Radarr/Prowlarr/Jellyfin | 5 min |
| `GET /api/network/orange-ping` | Latency to Google DNS + Cloudflare DNS | 30 s |
| `POST /api/network/orange-speed-test` | Official Ookla speedtest (on demand, 1 per 2 min) | — |
| `GET /api/system/resources` | CPU, RAM, disks, OS, uptime | 8 s |
| `GET /api/system/status` | Docker · Tailscale · Real-Debrid live checks | 30 s |
| `GET /api/gmail/inboxes` | Unread counts via Gmail OAuth | 2 min |
| `GET /api/qbittorrent/stats` | Active torrents, DL/UL speed | 10 s |
| `GET /api/weather` | Current weather — OpenWeatherMap | 10 min |
| `GET /api/health` | Health check | — |

---

## Security

| Layer | Protection |
|---|---|
| **Authentication** | Single password (scrypt hash only), signed `HttpOnly` + `SameSite=Strict` session cookie (7 days). Set it with `node scripts/set-password.cjs` — this also revokes all sessions. Login is limited to 5 failed attempts / 15 min per IP. |
| **Network filter** | Docker publishes ports *past* ufw, so the app checks the client IP itself: Tailscale, loopback and Docker bridges only by default (`ALLOWED_NETWORKS`). LAN clients get `403`. IPv4 only. |
| **Docker access** | No Docker socket in the dashboard: it talks to a [read-only socket proxy](https://github.com/Tecnativa/docker-socket-proxy) that only allows listing containers. |
| **Host access** | Only `/etc/os-release` and an empty probe directory are mounted — no host filesystem. |
| **Container** | Read-only root filesystem, non-root user, all capabilities dropped except `NET_RAW`, `no-new-privileges`, CPU / memory / PID limits. |
| **HTTP** | Helmet headers with a strict Content-Security-Policy, same-origin API (no CORS), cross-origin writes refused, generic error messages, 30 s timeout, 10 kB body limit, 200 req/min per IP. |
| **Abuse** | Speedtest is `POST`, one at a time, at most every 2 min. |
| **Commands** | `execFile` only (no shell), validated hosts. |
| **Secrets** | Jellyfin posters are proxied so the API key never reaches the browser; tokens are written to `.env` by the helper scripts, never printed. |

---

## Project structure

```
mon-dashboard/
├── src/
│   ├── App.tsx                  # Page layout only — bento grid + sections
│   ├── types.ts                 # API response shapes (mirror of api.js)
│   ├── config/services.ts       # Media stack: titles, links, container names
│   ├── lib/
│   │   ├── api.ts               # API_BASE + usePolling (pauses when tab hidden)
│   │   ├── format.ts            # Time, tones, Docker status → French
│   │   └── hooks.ts             # useNow, useActiveSection
│   ├── data/
│   │   ├── sources.ts           # Every endpoint polled exactly once
│   │   ├── DashboardDataProvider.tsx / context.ts
│   │   ├── derive.ts            # Live service health + "À surveiller" alerts
│   │   └── useInternetSpeed.ts  # On-demand Ookla speedtest
│   └── components/
│       ├── layout/              # CommandBar, Section
│       ├── ui/                  # Tile, Gauge, StatusDot, StateMessage, PosterCard
│       └── widgets/             # One file per tile / section
├── api.js                       # Express backend — all API routes
├── Dockerfile                   # Multi-stage build (builder + slim runtime)
├── docker-compose.yml           # Production deployment
├── scripts/                     # Gmail OAuth helpers, service install
└── .env.example                 # Full configuration reference
```

## Development

```bash
npm install
npm run dev        # Vite (:5173, proxies /api) + API server (:3001)
npm run build      # TypeScript check + Vite production build
npm run lint       # ESLint
```

---

**Repository** → [github.com/donsfak/mon-dashboard](https://github.com/donsfak/mon-dashboard)
