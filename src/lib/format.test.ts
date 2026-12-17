import { afterEach, describe, expect, it, vi } from 'vitest';
import { dockerStatusFr, formatDuration, greeting, latencyTone, timeAgo, usageTone } from './format';

describe('dockerStatusFr: Docker statuses as the containers report them, in French', () => {
  it.each([
    ['Up 2 hours (healthy)', 'Actif depuis 2 h · sain'],
    ['Up About an hour', 'Actif depuis environ 1 h'],
    ['Up 45 seconds (health: starting)', 'Actif depuis 45 s · démarrage'],
    ['Up 3 days (unhealthy)', 'Actif depuis 3 j · défaillant'],
    ['Up Less than a second', "Actif depuis moins d'une seconde"],
    ['Exited (137) 3 minutes ago', 'Arrêté (137) il y a 3 min'],
    ['Exited (0) 2 weeks ago', 'Arrêté (0) il y a 2 sem.'],
    ['Restarting (1) 5 seconds ago', 'Redémarre (1) · il y a 5 s'],
    ['Created', 'Créé'],
    ['Paused', 'En pause'],
  ])('%s → %s', (status, french) => {
    expect(dockerStatusFr(status)).toBe(french);
  });

  it('leaves an unknown status as it is', () => {
    expect(dockerStatusFr('Dead')).toBe('Dead');
  });
});

describe('timeAgo', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('from now to days', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T12:00:00Z'));
    const ago = (ms: number) => timeAgo(new Date(Date.now() - ms));
    expect(timeAgo(null)).toBeNull();
    expect(ago(30_000)).toBe("à l'instant");
    expect(ago(5 * 60_000)).toBe('il y a 5 min');
    expect(ago(3 * 3_600_000)).toBe('il y a 3 h');
    expect(ago(50 * 3_600_000)).toBe('il y a 2 j');
  });
});

describe('small formats', () => {
  it('formatDuration', () => {
    expect(formatDuration(0)).toBe('0 min');
    expect(formatDuration(59 * 60)).toBe('59 min');
    expect(formatDuration(2 * 3600 + 5 * 60)).toBe('2 h 05');
    expect(formatDuration(Number.NaN)).toBe('0 min');
    expect(formatDuration(-30)).toBe('0 min');
  });

  it('greeting by local hour', () => {
    const at = (h: number) => greeting(new Date(2026, 11, 17, h));
    expect([at(3), at(8), at(14), at(20)]).toEqual(['Bonne nuit', 'Bonjour', 'Bon après-midi', 'Bonsoir']);
  });

  it('tones: latency and usage thresholds', () => {
    expect([null, 20, 60, 119, 120].map(latencyTone)).toEqual(['idle', 'ok', 'warn', 'warn', 'error']);
    expect([10, 74, 75, 89, 90].map(usageTone)).toEqual(['ok', 'ok', 'warn', 'warn', 'error']);
  });
});
