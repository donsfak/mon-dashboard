import { useCallback, useEffect, useRef, useState } from 'react';

// The API is served from the same origin as the page (Vite proxies /api in dev)
export const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api';

// Fired when any request comes back 401 — the auth gate then shows the login screen
export const UNAUTHORIZED_EVENT = 'mediahub:unauthorized';

// Backend convention: 400 = service not configured in .env, anything else = unreachable
export type FetchState = 'loading' | 'ok' | 'unconfigured' | 'error';
export const stateFromStatus = (status: number): FetchState => status === 400 ? 'unconfigured' : 'error';

// A source whose last request failed but which still has the data of an earlier success: the
// data stays on screen, marked with its age (StaleBadge) — a blip on the link must not blank a tile
type Shown = { state: FetchState; data: unknown };
export const isStale = (p: Shown) => p.state === 'error' && p.data !== null;
// What makes a widget show a message (loading, not configured, unreachable) instead of its content
export const blocking = (p: Shown) => p.state !== 'ok' && !isStale(p);

// Backend returns API-relative paths (e.g. /api/jellyfin/image/…) — resolve against API_BASE
export const resolveApiUrl = (path: string | null) =>
  path?.startsWith('/api/') ? `${API_BASE}${path.slice(4)}` : path;

// A bit over the server's own 30 s request timeout: a hung request can't stay pending forever
const REQUEST_TIMEOUT_MS = 35_000;

type PollingOptions<T> = {
  delay?: number;                   // stagger the first request so startup isn't one burst
  transform?: (raw: unknown) => T;  // must be stable (module-level) — it's an effect dependency
};

export type Polled<T> = {
  data: T | null;
  state: FetchState;
  updatedAt: Date | null;
  refresh: () => Promise<void>;
};

/**
 * Polls an API path. Skips ticks while the tab is hidden and catches up as soon
 * as it becomes visible again, so a forgotten tab doesn't hammer the backend.
 * A tick also waits while a request is still running (an upstream can be slower than the
 * interval). refresh() always sends one — callers use it to see what they just changed — and
 * only the latest request's answer is kept, so a slow older one can't overwrite it.
 */
export function usePolling<T>(path: string, intervalMs: number, { delay = 0, transform }: PollingOptions<T> = {}): Polled<T> {
  const [data, setData] = useState<T | null>(null);
  const [state, setState] = useState<FetchState>('loading');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const mounted = useRef(true);
  const latest = useRef(0);    // number of the last request sent
  const pending = useRef(0);   // requests still running

  const refresh = useCallback(async () => {
    const mine = ++latest.current;
    pending.current++;
    const current = () => mounted.current && mine === latest.current;
    try {
      const res = await fetch(`${API_BASE}${path}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (!current()) return;
      if (res.status === 401) {
        window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
        return;
      }
      if (!res.ok) {
        setState(stateFromStatus(res.status));
        return;
      }
      const raw: unknown = await res.json();
      if (!current()) return;
      setData(transform ? transform(raw) : raw as T);
      setState('ok');
      setUpdatedAt(new Date());
    } catch {
      if (current()) setState('error');
    } finally {
      pending.current--;
    }
  }, [path, transform]);

  useEffect(() => {
    mounted.current = true;
    const refreshIfVisible = () => { if (!document.hidden && pending.current === 0) void refresh(); };
    const init = setTimeout(refresh, delay);
    const interval = setInterval(refreshIfVisible, intervalMs);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      mounted.current = false;
      clearTimeout(init);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [refresh, delay, intervalMs]);

  return { data, state, updatedAt, refresh };
}
