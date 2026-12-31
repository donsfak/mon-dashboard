# MEDIAHUB Dashboard

Personal media-center and home-server monitoring dashboard, protected by a password and reachable over Tailscale only.
Built with **React 19 + TypeScript + Vite** on the frontend and **Express 5** on the backend, deployed via Docker Compose.

**Live at** → `http://*.*.*.*` (Tailscale VPN)

---

## Features

Everything shown is live data — when a service is unreachable or not configured, its tile says so instead of showing placeholders.

### Aperçu (bento overview)
| Tile | Data source |
|---|---|
| Hero | Greeting, clock, date, live status of every media service, running containers, online VPN devices, unread mails |
| À surveiller | Aggregated incidents: unreachable services, stopped containers, disks ≥ 90 %, expired Gmail token, pending updates |
| Weather | OpenWeatherMap — temperature, feels-like, humidity, wind |
| Resources | CPU (200 ms sample), RAM, disk usage, host OS, uptime |
| Connexion | Latency to Google DNS + Cloudflare DNS, on-demand Ookla speedtest |
| Mailboxes | Gmail API (OAuth 2.0) — unread count per account |
| Calendar | Current month, weeks starting on Monday |

### Médias
| Rail | Data source |
|---|---|
| Continue watching | Jellyfin resume list with playback progress (posters proxied by the backend) |
| Recently added | Jellyseerr media with availability badge |
| Recent requests | Jellyseerr requests with requester, seasons and status |

### Musique
| Tile | Data source |
|---|---|
| Spotify | Now playing (cover, progress, device) with play / pause / previous / next (controls need Premium); the last track when nothing is playing |
| Écoutes récentes | Recently played tracks |

### Services
Jellyfin · Jellyseerr · Radarr · Sonarr · Prowlarr · RDT Client · qBittorrent — health derived from the live Docker state, real update checks (Arr stack + Jellyfin), live qBittorrent transfer stats.

### Veille
Personal tech watch across 8 themes — Data & IA, DevOps & auto-hébergement, Cloud, Web & JavaScript, Mobile, Sécurité, Blockchain & crypto, Cryptographie.

| Tab | Content |
|---|---|
| À la une | Hacker News front page, GitHub repos trending this week, Journal du Hacker, Korben — best of each source, interleaved |
| One tab per theme | ~25 RSS/Atom feeds (Hugging Face, AWS, Cloudflare, CERT-FR, The Hacker News, CoinDesk, Schneier, IACR ePrint…) + Hugging Face daily papers |
| À lire plus tard | Saved items |

Mark as read, save for later, or **send to Obsidian**: one click creates a note in `60-Veille/<section>/` of the `My-Brain` vault (the open tab's theme, else the item's) with an **AI summary in French and its key points**, plus the article's main images. The server reads the article (Firefox reader-mode engine — `@mozilla/readability` on `linkedom`) and the summary is written by the **local model** `ministral-3:3b`, run by the `ollama` service on the NVIDIA GPU (free; ~20–30 s per summary on a 4 GB card), or by Claude (`claude-opus-5`, `WATCH_SUMMARY_MODEL` to change it) when `OLLAMA_URL` is emptied and `ANTHROPIC_API_KEY` is set (`server/ai-summary.js`). If the summary is unavailable, the note says so and keeps the article's opening in its original language, and the next click asks again; when the page can't be read (paywall, bot protection) the feed excerpt is used.

When the vault's `60-Veille` folder is mounted (`OBSIDIAN_VEILLE_HOST_DIR`, default `/mnt/Data/data/My-Brain/60-Veille` → `/app/vault-veille`), the **server writes the note itself** (`POST /api/watch/obsidian`: known section only, file name built from the item's own title, never overwrites — a taken name gets ` 1`, ` 2`…) and the page then just opens it with `obsidian://open`. That also works inside **Obsidian's Web viewer**, which ignores `obsidian://` links. Without the mount (`OBSIDIAN_VEILLE_DIR=` empty), the page falls back to the `obsidian://new` link.

Every note gets properties — `tags: [veille, veille/<theme>]`, `source`, `url`, `publie`, `created` — and a link to **[[Veille MOC]]** (`60-Veille/Veille MOC.md`, Dataview views of all `#veille` notes). The summary starts ahead of time when an article is opened or saved for later, or when the pointer is on the Obsidian icon; if it takes more than 4 s after the click, the icon lights up and a second click sends the note (browsers only open an app right after a click). Ollama runs one request at a time, so the dashboard queues its calls in `server/model-queue.js`: a summary someone asks for goes before the ones the page only prefetched (which are moved up if someone asks for them), and a call's timeout only runs while the model works on it.

The list reloads every 45 s; the refresh icon next to the section title fetches the feeds now (each source at most every 2 min). Only public addresses are fetched: a feed link can't reach the LAN, the host or the Docker proxy. Read/saved state is kept in the `dashboard-data` volume. Sources and themes: `server/watch-config.js`; vault name: `src/config/watch.ts`.

### Outils
One-click launchers for daily desktop tools — VS Code, Jupyter (activates the `projet_data` conda env, starts the server if needed and opens its home page), PyCharm, IntelliJ IDEA, Android Studio, Obsidian. They open **on the server PC** through the MEDIAHUB launcher (see below); edit the list in `src/config/tools.ts`.

### Infrastructure
| Tile | Data source |
|---|---|
| Docker containers | Filterable list (all / running / stopped), problems first, statuses in French |
| Platform | Docker · Tailscale · Real-Debrid live checks, OS, uptime, VPN IP |
| Tailscale network | Devices from the Tailscale Cloud API, online first |

The layout is responsive (12 / 6 / 1 columns), keyboard-navigable, and honours *reduced motion*. Polling pauses while the tab is hidden.

### Veille — « Me concerne »
The security advisories that touch the software running on this server. The server lists the running containers and their version (pinned image tag, else the image's version label), and fetches each project's security advisories published on GitHub (repository advisories) twice a day; for each advisory the installed version is compared with the affected range and the fixed version (`server/stack-security.js`, `GET /api/watch/stack`). The tab shows the programs to update first — the worst advisories, the version that fixes them, a link to GitHub —, then the ones whose version is unknown (to check by hand), then the ones with no known flaw. A program with a flaw also raises a phone alert, ended once it's updated.

GitHub allows 60 unauthenticated requests an hour: enough for the 18 projects twice a day, but setting `GITHUB_TOKEN` (a fine-grained token with no permissions) raises it to 5,000. When GitHub doesn't answer, the advisories known before are kept, and the tab says advisories are unavailable rather than "no flaw".

### Alerts on the phone
Every minute the server checks its own API — the data the page shows — and pushes an alert to the phone through **ntfy** (the `ntfy` service, self-hosted): a stopped container, an unreachable service or a refused key (Jellyfin, Jellyseerr, qBittorrent, Gmail, Tailscale, Real-Debrid), a disk over 90 %, memory nearly full (memory ≥ 80 % and swap ≥ 90 %), an update available. An alert is sent after 2 checks in a row, its end ("Rétabli : …") after 2 checks without it (5 for memory) — an alert whose source doesn't answer is held, never reported as ended; alerts already sent are kept in `data/alerts-state.json`, so a redeploy doesn't send them again (`server/alerts.js`).

On the phone: install the ntfy app, add the server `http://<tailscale-ip>:8095` and subscribe to the topic `mediahub` (Tailscale on). The port is blocked from the LAN by the LAN firewall. On iOS, ntfy.sh relays the wake-up (a message id, never its text). `NTFY_URL=` (empty) turns alerts off.

### Backup of the Veille
The Veille's state — read and saved items (`watch-state.json`) and the alerts already sent — lives in the `dashboard-data` volume. Shortly after each start and then every day, the server copies it to `/mnt/Data/backups/mediahub-dashboard/<date>/` and keeps the last 14 days (`server/backup.js`; `BACKUP_HOST_DIR`, `BACKUP_KEEP_DAYS`; `BACKUP_DIR=` empty turns it off).

Restore a day (written as the server's own user, unlike `docker cp`):

```bash
docker exec -i mediahub-dashboard sh -c 'cat > /app/data/watch-state.json' < /mnt/Data/backups/mediahub-dashboard/<date>/watch-state.json
docker compose restart dashboard
```

Restart right after the copy: until then the server keeps the old state in memory, and an action in the Veille would write it back. A backup that keeps failing raises an alert on the phone after 26 h without a successful one.

---

## Stack

| Layer | Tech |
|---|---|
| Frontend | React 19, TypeScript, Vite 8, Tailwind CSS, Framer Motion, Lucide React |
| Backend | Express 5, Node.js 20 — serves the API **and** the built frontend on a single port |
| Security | Password auth (scrypt + signed cookie), IP allowlist, Helmet + CSP, rate limiting, read-only Docker socket proxy |
| Container | Docker + Docker Compose (multi-stage build, read-only root filesystem) |

---

## Quick start

```bash
git clone https://github.com/donsfak/mon-dashboard.git
cd mon-dashboard
cp .env.example .env
# Edit .env with your keys (see Configuration below)

node scripts/set-password.cjs     # required — the API stays locked without a password
docker compose up -d --build
```

Open `http://<tailscale-ip>:3000` (or `http://localhost:3000` on the server) and sign in.

---

## Configuration

All settings live in `.env`. See `.env.example` for the full reference.

```env
# ── Access control (required) ──────────────────────────────
DASHBOARD_PASSWORD_HASH=          # written by scripts/set-password.cjs
SESSION_SECRET=                   # written by scripts/set-password.cjs
ALLOWED_NETWORKS=100.64.0.0/10,127.0.0.0/8,172.16.0.0/12
BIND_ADDRESS=0.0.0.0
DOCKER_GID=985                    # stat -c '%g' /var/run/docker.sock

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
# OAuth client (recommended, never expires): admin console → Settings → OAuth clients,
# read-only scope "devices:core". The tailnet defaults to the client's own.
TAILSCALE_OAUTH_CLIENT_ID=
TAILSCALE_OAUTH_CLIENT_SECRET=tskey-client-xxxx
# Or an API key — expires after 90 days at most, then the VPN tile stops
# TAILSCALE_API_KEY=tskey-api-xxxx
# TAILSCALE_TAILNET=your-tailnet

# ── Weather (OpenWeatherMap) ───────────────────────────────
OPENWEATHER_API_KEY=
WEATHER_CITY=Abobo,CI

# ── Gmail OAuth ────────────────────────────────────────────
# Format: email:label:refresh_token — written by scripts/gmail-auth.cjs
GMAIL_ACCOUNTS=
GMAIL_OAUTH_CLIENT_ID=
GMAIL_OAUTH_CLIENT_SECRET=

# ── Spotify ────────────────────────────────────────────────
SPOTIFY_CLIENT_ID=
SPOTIFY_CLIENT_SECRET=
SPOTIFY_REFRESH_TOKEN=            # written by scripts/spotify-auth.cjs

# ── Real-Debrid ────────────────────────────────────────────
REAL_DEBRID_API_KEY=

# ── Disks to monitor ───────────────────────────────────────
DISK_PATHS=/host_root,/mnt/Data
```

A service whose variables are empty simply shows as *non configuré* on the dashboard.

---

## Helper scripts

| Script | Purpose |
|---|---|
| `node scripts/set-password.cjs` | Set or change the dashboard password (hidden prompt, scrypt hash only). Rotates `SESSION_SECRET`, which signs out every session. |
| `node scripts/gmail-auth.cjs` | Get a Gmail refresh token via a local loopback redirect and write it into `GMAIL_ACCOUNTS`. |
| `node scripts/spotify-auth.cjs` | Link your Spotify account (loopback redirect) and write `SPOTIFY_REFRESH_TOKEN`. |
| `bash scripts/logs.sh [live\|security\|proxy\|stats\|export]` | Log viewer — `security` shows blocked IPs and failed logins. Interactive menu without arguments. |

Apply changes to `.env` with `docker compose up -d --force-recreate`.

### Gmail OAuth notes
- **Publish the OAuth app** (Google Cloud Console → *Google Auth Platform* → *Audience* → **Publish app**, status *In production*). In *Testing* mode Google expires refresh tokens after **7 days**, which disconnects Gmail every week. For a personal app no verification is needed: Google just shows an "unverified app" warning during authorization — click *Advanced* → *Go to … (unsafe)*.
- After publishing, run `node scripts/gmail-auth.cjs` once more: tokens issued while in Testing keep their 7-day lifetime. The new token then stays valid unless you revoke access, change your Google password, or leave it unused for 6 months.
- Use a **Desktop app** OAuth client (loopback redirects work on any port). With a *Web application* client, add `http://127.0.0.1:53682` to its Authorized redirect URIs.
- Open the printed URL on the server itself — the redirect goes to `127.0.0.1`.

---

## API endpoints

All routes except `/api/health` and `/api/auth/*` require a valid session cookie.

| Endpoint | Description | Cache TTL |
|---|---|---|
| `POST /api/auth/login` | Sign in (`{ "password": "…" }`) — 5 failures / 15 min per IP | — |
| `POST /api/auth/logout` | Sign out | — |
| `GET /api/auth/session` | Session status | — |
| `GET /api/docker/containers` | Container list via the read-only Docker proxy | 10 s |
| `GET /api/tailscale/devices` | VPN device list (Tailscale Cloud API) | 30 s |
| `GET /api/jellyfin/movies` | Continue-watching items | 60 s |
| `GET /api/jellyfin/image/:id` | Poster proxy (keeps the Jellyfin API key server-side) | 1 day (browser) |
| `GET /api/jellyseer/requests` | Media requests with seasons + status | 60 s |
| `GET /api/jellyseer/recently-added` | Recently added media with availability | 60 s |
| `GET /api/services/updates` | Update check — Sonarr/Radarr/Prowlarr/Jellyfin | 5 min |
| `GET /api/network/orange-ping` | Latency to Google DNS + Cloudflare DNS | 30 s |
| `POST /api/network/orange-speed-test` | Official Ookla speedtest (on demand, 1 per 2 min) | — |
| `GET /api/system/resources` | CPU, RAM, swap, disks, OS, uptime | 8 s |
| `GET /api/system/status` | Docker · Tailscale · Real-Debrid live checks | 30 s |
| `GET /api/gmail/inboxes` | Unread counts via Gmail OAuth | 2 min |
| `GET /api/qbittorrent/stats` | Active torrents, DL/UL speed | 10 s |
| `GET /api/weather` | Current weather — OpenWeatherMap | 10 min |
| `GET /api/watch` | Tech watch: items, read/saved state | feeds 15–60 min |
| `POST /api/watch/read` · `DELETE /api/watch/read/:id` | Mark items read / unread | — |
| `POST /api/watch/saved/:id` · `DELETE /api/watch/saved/:id` | Save for later / remove | — |
| `POST /api/watch/refresh` | Fetch the feeds now (sources not fetched in the last 2 min) | — |
| `GET /api/watch/summary/:id` | AI summary in French + images of the item's page, for the Obsidian note (`?prefetch=1`: read ahead, served after the summaries someone asked for) | 24 h (failures 10 min) |
| `GET /api/health` | Health check (public) | — |

Convention: `400` = service not configured, `401` = not signed in, `502`/`500` = upstream unreachable.

Upstream checks are tolerant of a flaky home connection: each call is retried once (10 s timeout per attempt), Tailscale and Real-Debrid are only reported down after **3 minutes** without a successful response (immediately if the API key is rejected), and Gmail keeps showing the last unread count for up to 30 minutes during network blips — an expired token is reported separately.

---

## Security

| Layer | Protection |
|---|---|
| **Authentication** | Single password (scrypt hash only), signed `HttpOnly` + `SameSite=Strict` session cookie (7 days). Login is limited to 5 failed attempts / 15 min per IP. |
| **Network filter** | Docker publishes ports *past* ufw, so the app checks the client IP itself: Tailscale, loopback and Docker bridges only by default (`ALLOWED_NETWORKS`). LAN clients get `403`. IPv4 only. Add e.g. `192.168.1.0/24` to allow your LAN. |
| **Docker access** | No Docker socket in the dashboard: it talks to a [read-only socket proxy](https://github.com/Tecnativa/docker-socket-proxy) on an internal network that only allows listing containers. The proxy itself runs unprivileged (no root, no capabilities, read-only filesystem, 64 MB / 50 PIDs); set `DOCKER_GID` if the socket's group isn't 985. |
| **Host access** | Only `/etc/os-release` and an empty probe directory are mounted — no host filesystem. |
| **Container** | Read-only root filesystem, non-root user, all capabilities dropped except `NET_RAW`, `no-new-privileges`, CPU / memory / PID limits. |
| **HTTP** | Helmet headers with a strict Content-Security-Policy, same-origin API (no CORS), cross-origin writes refused, generic error messages, 30 s timeout, 10 kB body limit, 200 req/min per IP. |
| **Abuse** | Speedtest is `POST`, one at a time, at most every 2 min. qBittorrent logins back off for 5 min after a failure (avoids IP bans). |
| **Commands** | `execFile` only (no shell), validated hosts. |
| **Secrets** | Jellyfin posters are proxied so the API key never reaches the browser; tokens are written to `.env` by the helper scripts, never printed. `.env` is git-ignored. |

---

## Desktop launcher (Outils)

The dashboard runs in a container and cannot start desktop apps itself. The **Outils** tiles are `mediahub://<tool>` links that the browser hands to a small user-level handler, which only runs the actions listed in `host/launcher/mediahub-open` — nothing from the URL reaches a shell, and no port is opened.

```bash
bash host/launcher/install.sh      # once, as your user (no sudo)
```

- First click in the browser: allow *MEDIAHUB Launcher* and tick "always".
- Jupyter: activates the conda env, reuses a running server or starts one on `127.0.0.1:8888` (never exposed to the network), then opens its home page. Settings in `~/.config/mediahub/launcher.env`: `CONDA_ENV` (default `projet_data`), `JUPYTER_ROOT` (default `~`), `JUPYTER_PORT`, `CONDA_BASE`.
- Log: `~/.local/state/mediahub/launcher.log`.

---

## LAN firewall

Docker publishes container ports *past* ufw, so every device on the LAN can reach Portainer, the *arr apps, qBittorrent's WebUI, etc. `host/lan-firewall.sh` hooks Docker's `DOCKER-USER` chain and drops **new connections arriving on the LAN interfaces**, except an allowlist:

| Port | Kept open to the LAN for |
|---|---|
| 8096 | Jellyfin (TVs, phones) |
| 5055 | Jellyseerr |
| 6881 | BitTorrent peers |

Tailscale, the host itself, container-to-container traffic and containers' outgoing connections are not affected. New containers are covered automatically.

**IPv6** is filtered as well, in the `INPUT` chain: Docker's proxy accepts IPv6 connections on the host itself, where they never reach `DOCKER-USER`. No container port is open over IPv6 — LAN devices use the IPv4 address — only the host's own services: SSH (22), DHCPv6 (546), mDNS (5353) and Tailscale (41641). Any other program of the host that must be reached from the LAN over IPv6 has to be added to `ALLOW_PORTS6`.

```bash
sudo install -m 755 host/lan-firewall.sh /usr/local/sbin/mediahub-lan-firewall
sudo install -m 644 host/mediahub-lan-firewall.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now mediahub-lan-firewall
```

- Status: `sudo mediahub-lan-firewall status` · dropped attempts: `journalctl -k | grep mediahub-lan`
- Change the allowlist or interfaces in `/etc/default/mediahub-lan-firewall` (`ALLOW_PORTS="8096 5055 6881"`, `ALLOW_PORTS6="22 546 5353 41641"`, `LAN_IFACES="eno1 wlp4s0"`), then `sudo systemctl restart mediahub-lan-firewall`
- After a change to `host/lan-firewall.sh`: run the first `install` line again, then `sudo systemctl restart mediahub-lan-firewall`
- Disable: `sudo systemctl disable --now mediahub-lan-firewall`

---

## Project structure

```
mon-dashboard/
├── api.js                       # Express app — API routes + serves the built frontend
├── server/
│   └── security.js              # IP allowlist, password check, session cookies
├── src/
│   ├── App.tsx                  # Page layout only — bento grid + sections
│   ├── types.ts                 # API response shapes (mirror of api.js)
│   ├── auth/                    # AuthGate, LoginScreen, logout context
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
├── scripts/                     # set-password, Gmail OAuth, logs helper
├── host/                        # LAN firewall (systemd) + desktop launcher for the Outils tiles
├── Dockerfile                   # Multi-stage build (builder + slim runtime)
├── docker-compose.yml           # Dashboard + read-only Docker socket proxy
└── .env.example                 # Full configuration reference
```

---

## Operations

```bash
docker compose ps                      # status (dashboard + docker-proxy)
docker compose logs -f dashboard       # live logs — blocked IPs and failed logins are logged
docker compose up -d --force-recreate  # apply .env changes
docker compose up -d --build           # deploy a new version
```

Both containers use `restart: unless-stopped`, so they come back on their own after a reboot as long as the Docker service is enabled (`systemctl is-enabled docker`).

---

## Development

```bash
npm install
npm run dev        # Vite (:5173, proxies /api) + API server (:3001)
npm run build      # TypeScript check + Vite production build
npm run lint       # ESLint
npm test           # Server tests (node:test)
npm run test:ui    # Interface tests: hooks and components in jsdom (Vitest, Node ≥ 22)
```

Interface tests live next to their code (`src/**/*.test.ts[x]`), with shared helpers in `src/test/`. They never read `.env`. CI runs both suites on every pull request.

In development, set `DASHBOARD_PASSWORD_HASH` and `ALLOWED_NETWORKS` in `.env` as in production (the dev API reads `.env` directly).

---

App icons in `public/icons/` are the official logos of their respective projects (trademarks of their owners): most come from [homarr-labs/dashboard-icons](https://github.com/homarr-labs/dashboard-icons) (Apache-2.0), the JetBrains and Android Studio ones from the installed applications. They are served locally, not from a CDN.

**Repository** → [github.com/donsfak/mon-dashboard](https://github.com/donsfak/mon-dashboard)
