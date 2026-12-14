// Shapes returned by api.js — keep in sync with the backend routes

export type DockerContainer = {
  id: string;
  name: string;
  state: string;
  status: string;
  port: number | null;
  image: string;
};

export type TailscaleDevice = {
  id: string;
  name: string;
  ip: string;
  os: string;
  status: 'online' | 'offline';
};

export type JellyfinItem = {
  id: string;
  title: string;
  episodeTitle: string | null;
  episodeCode: string | null;
  year?: number;
  poster: string | null;
  playCount: number;
  lastPlayed: string | null;
  playbackPosition: number; // seconds
  duration: number;         // seconds
};

export type SeerrMedia = {
  id: number;
  title: string | null;
  year: number | null;
  type: string | null;
  poster: string | null;
  mediaStatus: number | null; // 4=partial, 5=available
};

export type SeerrRequest = SeerrMedia & {
  requestStatus: number | null; // 1=pending, 2=approved, 3=declined
  requestedBy: string | null;
  avatar: string | null;
  seasons: number[];
};

export type GmailInbox = {
  email: string;
  label: string;
  count: number;
  configured: boolean;
  status?: 'ok' | 'expired' | 'unreachable'; // expired = token revoked, unreachable = network
  stale?: boolean;                           // count from the last successful fetch
};

export type Weather = {
  city: string;
  country: string;
  temperature: number;
  feelsLike: number;
  humidity: number;
  description: string;
  weatherId: number;
  windSpeed: number;
};

export type Disk = { path: string; label: string; percent: number; usedGb: number; totalGb: number };

export type SystemResources = {
  cpu: number;
  ram: { percent: number; usedGb: number; totalGb: number };
  disks: Disk[];
  os?: string;
  uptime?: string | null;
};

export type SvcStatus = {
  active: boolean;
  configured?: boolean;
  running?: number;
  total?: number;
  reason?: 'auth' | 'unreachable'; // why active is false
  degraded?: boolean;              // recent failed check, still within the grace period
};
export type SystemStatus = { docker?: SvcStatus; tailscale?: SvcStatus; realDebrid?: SvcStatus };

export type QbtStats = { active: number; dlSpeed: string; ulSpeed: string; dlRaw: number; ulRaw: number };

export type PingResult = {
  name: string;
  host: string;
  timestamp: string;
  success: boolean;
  avgLatency: number | null;
  minLatency: number | null;
  maxLatency: number | null;
};
export type PingData = Record<string, PingResult>;

export type ServiceUpdates = Record<string, { updateAvailable: boolean | null }>;

export type SpeedResult = {
  download: number;
  upload: number;
  latency: number;
  isp?: string | null;
  server?: string | null;
};

export type SpotifyTrack = {
  id: string;
  title: string;
  artists: string;
  album: string | null;
  image: string | null;      // ~300 px
  imageLarge?: string | null; // 640 px
  url: string | null;
  durationMs: number;
  playedAt?: string; // recently played only
};

export type SpotifyState = {
  isPlaying: boolean;
  progressMs: number;
  track: SpotifyTrack | null; // null when no device is active
  device: { name: string; type: string; volume: number | null } | null;
  recent: SpotifyTrack[];
};

export type WatchItem = {
  id: string;
  title: string;
  url: string;
  excerpt?: string;
  source: string;
  sourceId: string;
  kind: 'article' | 'repo' | 'paper';
  themes: string[];
  featured?: boolean;        // general news shown in "À la une"
  publishedAt: string | null;
  score?: number | null;     // HN points, GitHub stars, HF upvotes
  comments?: number;
  commentsUrl?: string;
  language?: string | null;
  savedAt?: string;
};

export type WatchRelease = {
  name: string;
  logo: string;
  version: string;
  publishedAt: string | null;
  url: string;
};

// GET /api/watch/summary/:id — lead paragraphs and images of the item's page,
// plus Claude's French summary when the server has an API key
export type WatchSummary = {
  summary: string[];
  images: { url: string; alt: string }[];
  ai?: { summary: string; keyPoints: string[]; model: string };
};

// GET /api/watch/article/:id — the whole article as Markdown, in French (cut past ~40k characters)
// translated: 'partial' when the model stopped midway (the rest is in the original language)
// incomplete: the translation failed or stopped midway — the page asks again next time
export type WatchArticle = {
  markdown: string;
  truncated: boolean;
  translated?: boolean | 'partial';
  lines?: { translated: number; total: number };   // lines translated / lines to translate
  incomplete?: boolean;
};

export type WatchData = {
  themes: { id: string; label: string }[];
  items: WatchItem[];
  releases: WatchRelease[];
  read: string[];
  saved: WatchItem[];
  sources: { id: string; label: string; ok: boolean; fetchedAt: string | null }[];
};
