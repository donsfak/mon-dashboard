import { usePolling, resolveApiUrl } from '../lib/api';
import type {
  DockerContainer, SystemResources, SystemStatus, TailscaleDevice, Weather, GmailInbox,
  JellyfinItem, SeerrMedia, SeerrRequest, ServiceUpdates, QbtStats, PingData, SpotifyState, StackReport, WatchData
} from '../types';

const toMovies = (raw: unknown) =>
  (raw as JellyfinItem[]).slice(0, 10).map((m) => ({ ...m, poster: resolveApiUrl(m.poster) }));

// Every endpoint is polled exactly once, here. Intervals follow the backend cache TTLs.
export function useSources() {
  return {
    docker:        usePolling<DockerContainer[]>('/docker/containers', 10_000),
    resources:     usePolling<SystemResources>('/system/resources', 5_000),
    status:        usePolling<SystemStatus>('/system/status', 60_000, { delay: 200 }),
    tailscale:     usePolling<TailscaleDevice[]>('/tailscale/devices', 60_000, { delay: 400 }),
    weather:       usePolling<Weather>('/weather', 600_000),
    gmail:         usePolling<GmailInbox[]>('/gmail/inboxes', 120_000, { delay: 600 }),
    jellyfin:      usePolling<JellyfinItem[]>('/jellyfin/movies', 60_000, { transform: toMovies }),
    seerrAdded:    usePolling<SeerrMedia[]>('/jellyseer/recently-added', 90_000, { delay: 800 }),
    seerrRequests: usePolling<SeerrRequest[]>('/jellyseer/requests', 90_000, { delay: 800 }),
    updates:       usePolling<ServiceUpdates>('/services/updates', 300_000, { delay: 1200 }),
    qbittorrent:   usePolling<QbtStats>('/qbittorrent/stats', 10_000),
    ping:          usePolling<PingData>('/network/orange-ping', 30_000),
    spotify:       usePolling<SpotifyState>('/spotify/now-playing', 10_000, { delay: 300 }),
    // Cheap: the server answers from its cache and refreshes stale feeds in the background
    watch:         usePolling<WatchData>('/watch', 45_000, { delay: 1500 }),
    // Versions are read on each request, advisories refreshed by the server twice a day
    stack:         usePolling<StackReport>('/watch/stack', 10 * 60_000, { delay: 2500 }),
  };
}

export type Sources = ReturnType<typeof useSources>;
