import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UNAUTHORIZED_EVENT, resolveApiUrl, stateFromStatus, usePolling } from './api';

// A fetch whose answers the test hands out one by one, in any order
type Pending = { url: string; resolve: (r: Response) => void; reject: (e: Error) => void };
const controlledFetch = () => {
  const calls: Pending[] = [];
  const fetchMock = vi.fn((url: string) => new Promise<Response>((resolve, reject) => { calls.push({ url, resolve, reject }); }));
  vi.stubGlobal('fetch', fetchMock);
  return calls;
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); setHidden(false); });

describe('usePolling', () => {
  it('first request after its delay, then every interval; data, state and time', async () => {
    const calls = controlledFetch();
    const { result } = renderHook(() => usePolling<{ n: number }>('/docker/containers', 10_000, { delay: 500 }));
    expect(result.current.state).toBe('loading');
    await wait(499);
    expect(calls).toHaveLength(0);
    await wait(1);
    expect(calls.map((c) => c.url)).toEqual(['/api/docker/containers']);
    calls[0].resolve(json({ n: 1 }));
    await flush();
    expect(result.current).toMatchObject({ data: { n: 1 }, state: 'ok' });
    expect(result.current.updatedAt).toBeInstanceOf(Date);
    await wait(10_000);
    expect(calls).toHaveLength(2);
  });

  it('400 is "not configured", other errors and network failures are "error", the last data stays', async () => {
    const calls = controlledFetch();
    const { result } = renderHook(() => usePolling<number[]>('/weather', 1_000));
    await flush();
    calls[0].resolve(json([1]));
    await flush();
    await wait(1_000);
    calls[1].resolve(json({ error: 'Weather not configured' }, 400));
    await flush();
    expect(result.current).toMatchObject({ state: 'unconfigured', data: [1] });
    await wait(1_000);
    calls[2].resolve(json({}, 502));
    await flush();
    expect(result.current.state).toBe('error');
    await wait(1_000);
    calls[3].reject(new TypeError('Failed to fetch'));
    await flush();
    expect(result.current).toMatchObject({ state: 'error', data: [1] });
  });

  it('an expired session (401) sends the page back to the login screen', async () => {
    const calls = controlledFetch();
    const onUnauthorized = vi.fn();
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    const { result } = renderHook(() => usePolling('/gmail/inboxes', 60_000));
    await flush();
    calls[0].resolve(json({ error: 'Unauthorized' }, 401));
    await flush();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(result.current.state).toBe('loading');                         // nothing shown as an error
    window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  });

  it('a tick waits while a request is still running: a slow upstream is not hammered', async () => {
    const calls = controlledFetch();
    renderHook(() => usePolling('/qbittorrent/stats', 10_000));
    await flush();
    await wait(30_000);                                                    // 3 ticks, the first request still pending
    expect(calls).toHaveLength(1);
    calls[0].resolve(json({}));
    await flush();
    await wait(10_000);
    expect(calls).toHaveLength(2);
  });

  it('refresh() always sends, and only the latest answer is kept (a slow older one can\'t overwrite it)', async () => {
    const calls = controlledFetch();
    const { result } = renderHook(() => usePolling<{ v: string }>('/watch', 45_000));
    await flush();                                                         // request 1 (slow)
    let refreshed!: Promise<void>;
    act(() => { refreshed = result.current.refresh(); });                 // request 2, e.g. after "mark as read"
    expect(calls).toHaveLength(2);
    calls[1].resolve(json({ v: 'new' }));
    await act(async () => { await refreshed; });
    expect(result.current.data).toEqual({ v: 'new' });
    calls[0].resolve(json({ v: 'old' }));                                  // the older one arrives last
    await flush();
    expect(result.current.data).toEqual({ v: 'new' });
  });

  it('a hidden tab is not polled; it catches up as soon as it is shown again', async () => {
    const calls = controlledFetch();
    renderHook(() => usePolling('/system/resources', 5_000));
    await flush();
    calls[0].resolve(json({}));
    await flush();
    setHidden(true);
    await wait(60_000);
    expect(calls).toHaveLength(1);
    await act(async () => { setHidden(false); await vi.advanceTimersByTimeAsync(0); });
    expect(calls).toHaveLength(2);
  });

  it('transform shapes the answer; an answer after unmount is dropped', async () => {
    const calls = controlledFetch();
    const double = (raw: unknown) => (raw as number[]).map((n) => n * 2);
    const { result, unmount } = renderHook(() => usePolling<number[]>('/jellyfin/movies', 60_000, { transform: double }));
    await flush();
    calls[0].resolve(json([1, 2]));
    await flush();
    expect(result.current.data).toEqual([2, 4]);
    await wait(60_000);
    unmount();
    calls[1].resolve(json([9]));
    await flush();
    expect(result.current.data).toEqual([2, 4]);
  });
});

describe('helpers', () => {
  it('stateFromStatus and resolveApiUrl', () => {
    expect([400, 401, 500, 502].map(stateFromStatus)).toEqual(['unconfigured', 'error', 'error', 'error']);
    expect(resolveApiUrl('/api/jellyfin/image/abc')).toBe('/api/jellyfin/image/abc');
    expect(resolveApiUrl('https://image.tmdb.org/t/p/w300/x.jpg')).toBe('https://image.tmdb.org/t/p/w300/x.jpg');
    expect(resolveApiUrl(null)).toBeNull();
  });
});
