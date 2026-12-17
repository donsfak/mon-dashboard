import { useState } from 'react';
import type { FormEvent } from 'react';
import { motion } from 'framer-motion';
import { KeyRound, LayoutDashboard, Loader2, Lock } from 'lucide-react';
import { API_BASE } from '../lib/api';
import { ThemeSwitch } from '../components/ui/ThemeSwitch';

const ERRORS: Record<number, string> = {
  401: 'Mot de passe incorrect.',
  429: 'Trop de tentatives. Réessaie dans 15 minutes.',
  503: 'Aucun mot de passe configuré sur le serveur.',
};

export function LoginScreen({ configured, onSuccess }: { configured: boolean; onSuccess: () => void }) {
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password })
      });
      if (res.ok) {
        setPassword('');
        onSuccess();
        return;
      }
      setError(ERRORS[res.status] ?? 'Connexion impossible.');
    } catch {
      setError('Serveur injoignable.');
    } finally {
      setPending(false);
    }
  };

  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="fixed right-4 top-4 z-10"><ThemeSwitch /></div>
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        className="tile w-full max-w-sm p-8"
      >
        <div aria-hidden className="pointer-events-none absolute -right-20 -top-20 h-56 w-56 rounded-full bg-linear-to-br/srgb from-cyan-400/25 to-violet-500/20 blur-3xl" />

        <div className="relative">
          <span className="grid h-11 w-11 place-items-center rounded-2xl bg-linear-to-br/srgb from-cyan-400 via-violet-500 to-fuchsia-500 shadow-lg shadow-violet-500/30">
            <LayoutDashboard className="h-5 w-5 text-snow" aria-hidden />
          </span>
          <h1 className="mt-5 font-display text-2xl font-semibold tracking-tight text-white">MEDIAHUB</h1>
          <p className="mt-1 text-sm text-slate-400">Accès réservé. Entre ton mot de passe pour continuer.</p>

          {!configured ? (
            <div className="mt-6 rounded-2xl border border-amber-400/25 bg-amber-500/[0.06] p-4 text-sm text-amber-100">
              <p className="font-medium">Mot de passe non configuré</p>
              <p className="mt-1 text-xs text-amber-200/70">
                Sur le serveur : <code className="font-mono">node scripts/set-password.cjs</code>, puis redémarre le conteneur.
              </p>
            </div>
          ) : (
            <form onSubmit={submit} className="mt-6 space-y-3">
              <label htmlFor="password" className="sr-only">Mot de passe</label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden />
                <input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  autoFocus
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Mot de passe"
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? 'login-error' : undefined}
                  className="w-full rounded-xl border border-white/10 bg-surface-1 py-2.5 pl-10 pr-3 text-sm text-white placeholder:text-slate-500 focus:border-cyan-400/50 focus:outline-hidden focus:ring-2 focus:ring-cyan-400/30"
                />
              </div>
              {error && <p id="login-error" role="alert" className="text-xs text-rose-300">{error}</p>}
              <button
                type="submit"
                disabled={pending || !password}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-linear-to-r/srgb from-cyan-500 via-violet-500 to-fuchsia-500 py-3 text-sm font-semibold text-snow shadow-lg shadow-cyan-500/20 transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Lock className="h-4 w-4" aria-hidden />}
                Se connecter
              </button>
            </form>
          )}
        </div>
      </motion.div>
    </main>
  );
}
