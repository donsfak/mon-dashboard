import { useCallback, useEffect, useRef, useState } from 'react';

const fallbackApiBase = `http://${window.location.hostname}:3001/api`;
const envApiBase = import.meta.env.VITE_API_BASE_URL;
export const API_BASE = envApiBase && (!envApiBase.includes('localhost') || window.location.hostname === 'localhost')
  ? envApiBase
  : fallbackApiBase;

// Backend convention: 400 = service not configured in .env, anything else = unreachable
export type FetchState = 'loading' | 'ok' | 'unconfigured' | 'error';
export const stateFromStatus = (status: number): FetchState => status === 400 ? 'unconfigured' : 'error';

// Backend returns API-relative paths (e.g. /api/jellyfin/image/…) — resolve against API_BASE
export const resolveApiUrl = (path: string | null) =>
  path?.startsWith('/api/') ? `${API_BASE}${path.slice(4)}` : path;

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
 */
export function usePolling<T>(path: string, intervalMs: number, { delay = 0, transform }: PollingOptions<T> = {}): Polled<T> {
  const [data, setData] = useState<T | null>(null);
  const [state, setState] = useState<FetchState>('loading');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}${path}`);
      if (!mounted.current) return;
      if (!res.ok) {
        setState(stateFromStatus(res.status));
        return;
      }
      const raw: unknown = await res.json();
      if (!mounted.current) return;
      setData(transform ? transform(raw) : raw as T);
      setState('ok');
      setUpdatedAt(new Date());
    } catch {
      if (mounted.current) setState('error');
    }
  }, [path, transform]);

  useEffect(() => {
    mounted.current = true;
    const refreshIfVisible = () => { if (!document.hidden) void refresh(); };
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
