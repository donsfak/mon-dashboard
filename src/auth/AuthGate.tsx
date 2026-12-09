import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { API_BASE, UNAUTHORIZED_EVENT } from '../lib/api';
import { AuthContext } from './context';
import { LoginScreen } from './LoginScreen';

type Status = 'checking' | 'authenticated' | 'anonymous';

// Renders children only with a valid session; nothing is polled before login
export function AuthGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('checking');
  const [configured, setConfigured] = useState(true);

  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE}/auth/session`)
      .then(async (res) => {
        if (!alive) return;
        if (res.ok) return setStatus('authenticated');
        const body = await res.json().catch(() => ({}));
        setConfigured(body.configured !== false);
        setStatus('anonymous');
      })
      .catch(() => alive && setStatus('anonymous'));

    // Any API call answering 401 (expired session) sends the user back to login
    const onUnauthorized = () => setStatus('anonymous');
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => {
      alive = false;
      window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    };
  }, []);

  const logout = useCallback(async () => {
    await fetch(`${API_BASE}/auth/logout`, { method: 'POST' }).catch(() => undefined);
    setStatus('anonymous');
  }, []);

  const value = useMemo(() => ({ logout }), [logout]);

  if (status === 'checking') {
    return <div className="grid min-h-screen place-items-center text-sm text-slate-500" aria-busy="true">Chargement…</div>;
  }
  if (status === 'anonymous') {
    return <LoginScreen configured={configured} onSuccess={() => setStatus('authenticated')} />;
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
