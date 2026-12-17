import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StaleBadge } from './StaleBadge';
import { InboxTile } from '../widgets/InboxTile';
import { DockerTile } from '../widgets/InfraTiles';
import { DashboardContext } from '../../data/context';
import { blocking, isStale } from '../../lib/api';
import type { FetchState } from '../../lib/api';
import { healthySources } from '../../test/sources';
import type { DockerContainer, GmailInbox } from '../../types';

const NOW = new Date('2026-12-17T21:30:00');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
// A source as usePolling leaves it: updatedAt is the time of the last success
const source = <T,>(data: T | null, state: FetchState, updatedAt: Date | null = data === null ? null : minutesAgo(12)) =>
  ({ data, state, updatedAt, refresh: async () => {} });

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); });

describe('isStale / blocking', () => {
  it('a failed request with earlier data keeps the data; without data, or loading, a message', () => {
    const cases: [FetchState, unknown, boolean, boolean][] = [
      ['ok', [1], false, false],
      ['error', [1], true, false],          // stale: data stays on screen
      ['error', null, false, true],         // never answered: "injoignable"
      ['loading', null, false, true],
      ['unconfigured', null, false, true],
      ['unconfigured', [1], false, true],   // not configured any more: said so
    ];
    for (const [state, data, stale, blocks] of cases) {
      expect([isStale({ state, data }), blocking({ state, data })], `${state} ${JSON.stringify(data)}`).toEqual([stale, blocks]);
    }
  });
});

describe('StaleBadge', () => {
  it('the age of the data, and the time of the last success on hover', () => {
    render(<StaleBadge source={source(['x'], 'error')} />);
    const badge = screen.getByRole('status');
    expect(badge.textContent).toBe('Données il y a 12 min');
    expect(badge.getAttribute('title')).toBe('Le service ne répond plus : données de 21:18, la dernière mise à jour réussie');
  });

  it('nothing while the source answers, or when there is no data to age', () => {
    const { container } = render(<><StaleBadge source={source(['x'], 'ok')} /><StaleBadge source={source(null, 'error')} /></>);
    expect(container.textContent).toBe('');
  });
});

const inbox: GmailInbox = { email: 'me@example.com', label: 'Perso', count: 3, configured: true, status: 'ok' };
const container: DockerContainer = { id: '1', name: 'jellyfin', image: 'jellyfin/jellyfin', state: 'running', status: 'Up 2 hours', port: null };
const withSources = (over: object, ui: ReactNode) =>
  render(<DashboardContext.Provider value={healthySources(over as never)}>{ui}</DashboardContext.Provider>);

describe('tiles keep their last data through a failed request', () => {
  it('Gmail: fresh data, then stale data with its age, then a message when there is none', () => {
    const { unmount } = withSources({ gmail: source([inbox], 'ok') }, <InboxTile />);
    expect(screen.getByText('Perso')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    unmount();

    const stale = withSources({ gmail: source([inbox], 'error') }, <InboxTile />);
    expect(screen.getByText('Perso')).toBeTruthy();                       // not blanked
    expect(screen.getByRole('status').textContent).toBe('Données il y a 12 min');
    expect(screen.queryByText(/injoignable/)).toBeNull();
    stale.unmount();

    withSources({ gmail: source(null, 'error') }, <InboxTile />);
    expect(screen.getByText('Gmail injoignable')).toBeTruthy();
  });

  it('Docker: the containers and their count stay, marked as stale', () => {
    withSources({ docker: source([container], 'error') }, <DockerTile />);
    expect(screen.getByText('jellyfin')).toBeTruthy();
    expect(screen.getByText('1/1 actifs')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Données il y a 12 min');
  });
});
