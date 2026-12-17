// Test data shaped like the dashboard's polled sources (src/data/sources.ts)
import type { FetchState, Polled } from '../lib/api';
import type { Sources } from '../data/sources';

export const polled = <T,>(data: T | null, state: FetchState = data === null ? 'loading' : 'ok'): Polled<T> => ({
  data,
  state,
  updatedAt: data === null ? null : new Date('2026-12-17T12:00:00Z'),
  refresh: async () => {},
});

// A source with no data that fits any type: failed ('error'), not configured, or still loading
export const noData = (state: FetchState = 'loading') => polled<never>(null, state);

// Every source answered, nothing wrong; override what a test needs
export const healthySources = (over: Partial<Sources> = {}): Sources => ({
  docker: polled([
    { id: '1', name: 'jellyfin', image: 'jellyfin/jellyfin', state: 'running', status: 'Up 2 hours (healthy)' },
    { id: '2', name: 'seerr', image: 'ghcr.io/seerr-team/seerr', state: 'running', status: 'Up 2 hours (healthy)' },
  ]),
  resources: polled({ cpu: 5, ram: { percent: 40, usedGb: 6, totalGb: 15 }, disks: [{ path: '/', label: '/', percent: 50, usedGb: 50, totalGb: 100 }] }),
  status: polled({ docker: { active: true }, tailscale: { active: true, configured: true }, realDebrid: { active: true, configured: true } }),
  tailscale: polled([]),
  weather: polled({ city: 'Abobo' }),
  gmail: polled([{ email: 'me@example.com', label: 'Inbox', count: 1, configured: true, status: 'ok' }]),
  jellyfin: polled([]),
  seerrAdded: polled([]),
  seerrRequests: polled([]),
  updates: polled({}),
  qbittorrent: polled({ active: 1, dlSpeed: '1.2 MB/s', ulSpeed: '0.1 KB/s', dlRaw: 1200000, ulRaw: 80 }),
  ping: noData(),
  spotify: noData(),
  watch: noData(),
  stack: noData(),
  ...over,
} as unknown as Sources);
