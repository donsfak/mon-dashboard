import { describe, expect, it } from 'vitest';
import { buildAlerts, buildServices } from './derive';
import { healthySources, noData, polled } from '../test/sources';
import type { DockerContainer } from '../types';

const container = (name: string, state = 'running', status = 'Up 2 hours'): DockerContainer =>
  ({ id: name, name, image: `${name}:latest`, state, status, port: null });

describe('buildServices: the tiles of the "Services" section', () => {
  it('health from the container of the same name, its status in French', () => {
    const live = buildServices([container('Jellyfin', 'running', 'Up 2 hours (healthy)'), container('radarr', 'exited', 'Exited (1) 3 minutes ago')], null, null);
    const byTitle = Object.fromEntries(live.map((s) => [s.title, s]));
    expect(byTitle.Jellyfin.health).toBe('running');                       // names compared lower-case
    expect(byTitle.Jellyfin.stats).toEqual([{ label: 'Conteneur', value: 'Actif depuis 2 h · sain' }]);
    expect(byTitle.Radarr.health).toBe('stopped');
    expect(byTitle.Sonarr.health).toBe('unknown');                         // no container: no signal
  });

  it('qBittorrent may run outside Docker: an answer from its API proves it is up', () => {
    const qbt = buildServices([], null, { active: 2, dlSpeed: '1.2 MB/s', ulSpeed: '0 KB/s', dlRaw: 1, ulRaw: 0 }).find((s) => s.title === 'qBittorrent')!;
    expect(qbt.health).toBe('running');
    expect(qbt.stats).toEqual([{ label: 'Actifs', value: '2 torrents' }, { label: '↓ / ↑', value: '1.2 MB/s · 0 KB/s' }]);
  });

  it('updates only for the services the backend checks', () => {
    const live = buildServices([], { jellyfin: { updateAvailable: true }, sonarr: { updateAvailable: false } }, null);
    const update = (title: string) => live.find((s) => s.title === title)!.updateAvailable;
    expect([update('Jellyfin'), update('Sonarr'), update('Radarr'), update('Seerr')]).toEqual([true, false, null, null]);
  });
});

describe('buildAlerts: the "À surveiller" list', () => {
  it('nothing when everything answers', () => {
    const src = healthySources();
    expect(buildAlerts(src, buildServices(src.docker.data, null, null))).toEqual([]);
  });

  it('the dashboard API down is said once, not once per source', () => {
    const src = healthySources({ status: noData('error'), resources: noData('error'), docker: noData('error'), gmail: noData('error') });
    expect(buildAlerts(src, [])).toEqual([{ id: 'api', level: 'error', title: 'API du dashboard injoignable', detail: 'Le serveur Express ne répond pas.' }]);
  });

  it('one alert per problem, errors first', () => {
    const src = healthySources({
      docker: polled([container('jellyfin'), container('sonarr', 'exited'), container('radarr', 'exited')]),
      seerrRequests: noData('error'),
      weather: noData('unconfigured'),
      gmail: polled([
        { email: 'a@x', label: 'A', count: 0, configured: true, status: 'expired' },
        { email: 'b@x', label: 'B', count: 0, configured: true, status: 'unreachable' },
        { email: 'c@x', label: 'C', count: 0, configured: false },                    // older backend: no status
      ]),
      resources: polled({ cpu: 1, ram: { percent: 1, usedGb: 1, totalGb: 1 }, disks: [{ path: '/mnt/Data', label: '/mnt/Data', percent: 93, usedGb: 930, totalGb: 1000 }] }),
      status: polled({ realDebrid: { active: false, configured: true, reason: 'auth' } }),
    } as never);
    const live = buildServices(src.docker.data, { jellyfin: { updateAvailable: true } }, null);
    expect(buildAlerts(src, live).map((a) => [a.level, a.title, a.detail])).toEqual([
      ['error', 'Seerr injoignable', 'Service arrêté ou clé API refusée.'],
      ['error', 'Real-Debrid : clé API refusée', 'Mets à jour REAL_DEBRID_API_KEY dans .env.'],
      ['warn', 'Gmail déconnecté : a@x', 'Jeton expiré — relancer scripts/gmail-auth.cjs.'],
      ['warn', 'Gmail injoignable', 'Aucune réponse de Google depuis plus de 30 minutes.'],
      ['warn', 'Gmail déconnecté : c@x', 'Jeton expiré — relancer scripts/gmail-auth.cjs.'],
      ['warn', '2 conteneurs arrêtés', 'sonarr, radarr'],
      ['warn', 'Disque /mnt/Data plein à 93 %', '930 / 1000 Go utilisés'],
      ['info', 'Météo non configuré', 'Variables manquantes dans .env.'],
      ['info', 'Mises à jour disponibles', 'Jellyfin'],
    ]);
  });

  it('Real-Debrid unreachable is told apart from a refused key', () => {
    const src = healthySources({ status: polled({ realDebrid: { active: false, configured: true, reason: 'unreachable' } }) } as never);
    expect(buildAlerts(src, []).map((a) => a.title)).toEqual(['Real-Debrid injoignable']);
  });
});
