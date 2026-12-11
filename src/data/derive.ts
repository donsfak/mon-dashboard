import { useMemo } from 'react';
import { services } from '../config/services';
import type { ServiceConfig } from '../config/services';
import type { DockerContainer, QbtStats, ServiceUpdates } from '../types';
import type { Sources } from './sources';
import { useDashboard } from './context';
import { dockerStatusFr } from '../lib/format';

// ── Services: static config + live signals ─────────────────────────────────

// running/stopped come from the Docker container list (or live API stats); unknown = no live signal
export type ServiceHealth = 'running' | 'stopped' | 'unknown';
export type ServiceStat = { label: string; value: string };
export type LiveService = ServiceConfig & {
  health: ServiceHealth;
  updateAvailable: boolean | null;
  stats: ServiceStat[];
};

export function buildServices(
  containers: DockerContainer[] | null,
  updates: ServiceUpdates | null,
  qbt: QbtStats | null
): LiveService[] {
  return services.map((svc) => {
    const container = containers?.find((c) => c.name.toLowerCase() === svc.container);
    let health: ServiceHealth = container ? (container.state === 'running' ? 'running' : 'stopped') : 'unknown';
    const stats: ServiceStat[] = [];

    if (svc.container === 'qbittorrent' && qbt) {
      // qBittorrent may run on the host rather than in Docker — a stats response proves it's up
      health = 'running';
      stats.push(
        { label: 'Actifs', value: `${qbt.active} torrent${qbt.active !== 1 ? 's' : ''}` },
        { label: '↓ / ↑', value: `${qbt.dlSpeed} · ${qbt.ulSpeed}` }
      );
    } else if (container) {
      stats.push({ label: 'Conteneur', value: dockerStatusFr(container.status) });
    }

    const updateAvailable = svc.updateKey ? updates?.[svc.updateKey]?.updateAvailable ?? null : null;
    return { ...svc, health, stats, updateAvailable };
  });
}

export function useLiveServices() {
  const { docker, updates, qbittorrent } = useDashboard();
  return useMemo(
    () => buildServices(docker.data, updates.data, qbittorrent.data),
    [docker.data, updates.data, qbittorrent.data]
  );
}

// ── Alerts: everything that deserves attention, in one list ────────────────

export type AlertLevel = 'error' | 'warn' | 'info';
export type Alert = { id: string; level: AlertLevel; title: string; detail?: string };

const SOURCE_LABELS: [keyof Sources, string][] = [
  ['docker', 'Docker'],
  ['tailscale', 'Tailscale'],
  ['jellyfin', 'Jellyfin'],
  ['seerrRequests', 'Jellyseerr'],
  ['qbittorrent', 'qBittorrent'],
  ['gmail', 'Gmail'],
  ['weather', 'Météo'],
];

const LEVEL_ORDER: Record<AlertLevel, number> = { error: 0, warn: 1, info: 2 };

export function buildAlerts(src: Sources, live: LiveService[]): Alert[] {
  // If the dashboard API itself is down, every source fails — report that once
  if (src.status.state === 'error' && src.resources.state === 'error' && src.docker.state === 'error') {
    return [{ id: 'api', level: 'error', title: 'API du dashboard injoignable', detail: 'Le serveur Express (port 3001) ne répond pas.' }];
  }

  const alerts: Alert[] = [];

  for (const [key, label] of SOURCE_LABELS) {
    const { state } = src[key];
    if (state === 'error') {
      alerts.push({ id: `src-${key}`, level: 'error', title: `${label} injoignable`, detail: 'Service arrêté ou clé API refusée.' });
    } else if (state === 'unconfigured') {
      alerts.push({ id: `src-${key}`, level: 'info', title: `${label} non configuré`, detail: 'Variables manquantes dans .env.' });
    }
  }

  // The backend only reports a service down after 3 min without a response, or at once for a rejected key
  const rd = src.status.data?.realDebrid;
  if (rd?.configured && !rd.active) {
    alerts.push(rd.reason === 'auth'
      ? { id: 'realdebrid', level: 'error', title: 'Real-Debrid : clé API refusée', detail: 'Mets à jour REAL_DEBRID_API_KEY dans .env.' }
      : { id: 'realdebrid', level: 'error', title: 'Real-Debrid injoignable', detail: 'Aucune réponse depuis plus de 3 minutes.' });
  }

  for (const inbox of src.gmail.data ?? []) {
    // Older backends only send `configured`
    const status = inbox.status ?? (inbox.configured ? 'ok' : 'expired');
    if (status === 'expired') {
      alerts.push({ id: `gmail-${inbox.email}`, level: 'warn', title: `Gmail déconnecté : ${inbox.email}`, detail: 'Jeton expiré — relancer scripts/gmail-auth.cjs.' });
    } else if (status === 'unreachable') {
      alerts.push({ id: `gmail-${inbox.email}`, level: 'warn', title: 'Gmail injoignable', detail: 'Aucune réponse de Google depuis plus de 30 minutes.' });
    }
  }

  const stopped = (src.docker.data ?? []).filter((c) => c.state !== 'running');
  if (stopped.length > 0) {
    alerts.push({
      id: 'docker-stopped',
      level: 'warn',
      title: `${stopped.length} conteneur${stopped.length > 1 ? 's' : ''} arrêté${stopped.length > 1 ? 's' : ''}`,
      detail: stopped.map((c) => c.name).join(', ')
    });
  }

  for (const disk of src.resources.data?.disks ?? []) {
    if (disk.percent >= 90) {
      alerts.push({ id: `disk-${disk.path}`, level: 'warn', title: `Disque ${disk.label} plein à ${disk.percent} %`, detail: `${disk.usedGb} / ${disk.totalGb} Go utilisés` });
    }
  }

  const outdated = live.filter((s) => s.updateAvailable === true).map((s) => s.title);
  if (outdated.length > 0) {
    alerts.push({ id: 'updates', level: 'info', title: 'Mises à jour disponibles', detail: outdated.join(', ') });
  }

  return alerts.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
}

export function useAlerts() {
  const sources = useDashboard();
  const live = useLiveServices();
  return useMemo(() => buildAlerts(sources, live), [sources, live]);
}
