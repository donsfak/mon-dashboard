import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WatchSection } from './WatchSection';
import { DashboardContext } from '../../data/context';
import { UNAUTHORIZED_EVENT } from '../../lib/api';
import { healthySources, polled } from '../../test/sources';
import type { StackReport, WatchData, WatchItem } from '../../types';

const item = (id: string, title: string, extra: Partial<WatchItem> = {}): WatchItem => ({
  id: id.padStart(16, '0'), title, url: `https://example.com/${id}`, source: 'Le Journal', sourceId: 'journal',
  kind: 'article', themes: ['devops'], featured: true, publishedAt: '2026-12-17T08:00:00Z', ...extra,
});
const watchData = (items: WatchItem[], over: Partial<WatchData> = {}): WatchData => ({
  themes: [{ id: 'devops', label: 'DevOps & auto-hébergement' }], items, read: [], saved: [],
  sources: [{ id: 'journal', label: 'Le Journal', ok: true, fetchedAt: '2026-12-17T08:00:00Z' }], ...over,
});
const stack: StackReport = { checkedAt: '2026-12-17T08:00:00Z', software: [{ name: 'Jellyfin', repo: 'jellyfin/jellyfin', container: 'jellyfin', version: '12.4.0', status: 'ok', worst: null, advisories: [] }] };

const show = (data: WatchData) => {
  const refresh = vi.fn(async () => {});
  const sources = healthySources({ watch: { ...polled(data), refresh }, stack: polled(stack) } as never);
  render(<DashboardContext.Provider value={sources}><WatchSection /></DashboardContext.Provider>);
  return { refresh };
};
const answer = (status: number) => vi.fn(async () => new Response(status === 200 ? '{"ok":true}' : '{}', { status }));
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('WatchSection: "Me concerne"', () => {
  const news = [
    item('1', 'Jellyfin 12.5 is out', { concerns: ['Jellyfin'] }),
    item('2', 'A new database engine'),
  ];

  it('items naming an installed program carry a chip, and are listed under the advisories', () => {
    show(watchData(news));
    expect(screen.getByText('Me concerne : Jellyfin')).toBeTruthy();       // "À la une"
    const tab = screen.getByRole('tab', { name: /Me concerne/ });
    expect(tab.textContent).toMatch(/1$/);                                  // one unread
    fireEvent.click(tab);
    expect(screen.getByText('aucun touché')).toBeTruthy();                  // the advisories
    expect(screen.getByRole('heading', { name: 'Dans l’actualité' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Jellyfin 12.5 is out/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /A new database engine/ })).toBeNull();
  });

  it('no news about the installed programs: no empty list under the advisories', () => {
    show(watchData([news[1]]));
    fireEvent.click(screen.getByRole('tab', { name: /Me concerne/ }));
    expect(screen.queryByRole('heading', { name: 'Dans l’actualité' })).toBeNull();
  });
});

describe('WatchSection: what the server refused is undone', () => {
  it('"Lire plus tard" is undone when the server fails, kept when it agrees', async () => {
    vi.stubGlobal('fetch', answer(500));
    const { refresh } = show(watchData([item('1', 'Rust in the kernel')]));
    fireEvent.click(screen.getByRole('button', { name: 'Lire plus tard' }));
    expect(screen.getByRole('button', { name: 'Retirer de « À lire plus tard »' })).toBeTruthy();   // shown at once
    await flush();
    expect(screen.getByRole('button', { name: 'Lire plus tard' })).toBeTruthy();                    // undone
    expect(refresh).toHaveBeenCalled();
    vi.stubGlobal('fetch', answer(200));
    fireEvent.click(screen.getByRole('button', { name: 'Lire plus tard' }));
    await flush();
    expect(screen.getByRole('button', { name: 'Retirer de « À lire plus tard »' })).toBeTruthy();
  });

  it('marking as read: undone when offline; an expired session goes back to the login screen', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    show(watchData([item('1', 'Rust in the kernel')]));
    const row = screen.getByRole('link', { name: /Rust in the kernel/ }).closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Marquer comme lu' }));
    expect(within(row).getByRole('button', { name: 'Marquer comme non lu' })).toBeTruthy();
    await flush();
    expect(within(row).getByRole('button', { name: 'Marquer comme lu' })).toBeTruthy();

    const onUnauthorized = vi.fn();
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    vi.stubGlobal('fetch', answer(401));
    fireEvent.click(within(row).getByRole('button', { name: 'Marquer comme lu' }));
    await flush();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(within(row).getByRole('button', { name: 'Marquer comme lu' })).toBeTruthy();
    window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  });

  it('"Non lus seulement" hides what is read', () => {
    show(watchData([item('1', 'Read one'), item('2', 'Unread one')], { read: ['0000000000000001'] }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Non lus seulement' }));
    expect(screen.queryByRole('link', { name: /Read one/ })).toBeNull();
    expect(screen.getByRole('link', { name: /Unread one/ })).toBeTruthy();
  });
});
