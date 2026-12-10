import { CircleAlert, CircleDashed, Settings2 } from 'lucide-react';
import type { FetchState } from '../../lib/api';

// Shown in place of a widget's content whenever its source isn't 'ok'
export function StateMessage({ state, service, compact = false }: { state: FetchState; service: string; compact?: boolean }) {
  if (state === 'ok') return null;

  if (state === 'loading') {
    return (
      <div className={`space-y-2.5 ${compact ? 'py-1' : 'py-3'}`} aria-busy="true" aria-label="Chargement">
        <div className="h-3 w-3/4 animate-pulse rounded-full bg-white/[0.07]" />
        <div className="h-3 w-1/2 animate-pulse rounded-full bg-white/[0.05]" />
      </div>
    );
  }

  const unconfigured = state === 'unconfigured';
  const Icon = unconfigured ? Settings2 : CircleAlert;
  return (
    <div className={`flex items-center gap-3 rounded-2xl border border-dashed px-4 ${compact ? 'py-2.5' : 'py-4'} ${
      unconfigured ? 'border-white/10 text-slate-400' : 'border-rose-400/25 bg-rose-500/[0.04] text-rose-200/90'
    }`}>
      <Icon className="h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0">
        <p className="text-sm font-medium">{service} {unconfigured ? 'non configuré' : 'injoignable'}</p>
        {!compact && (
          <p className="text-xs text-slate-400">
            {unconfigured ? 'Ajoute ses variables dans .env.' : 'Service arrêté ou clé API refusée.'}
          </p>
        )}
      </div>
    </div>
  );
}

export function EmptyMessage({ children }: { children: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-dashed border-white/10 px-4 py-4 text-sm text-slate-500">
      <CircleDashed className="h-4 w-4 shrink-0" aria-hidden />
      {children}
    </div>
  );
}
