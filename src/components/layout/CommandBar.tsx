import { Boxes, Clapperboard, LayoutDashboard, LayoutGrid, Layers, LogOut, Music, Newspaper, Server, ShieldCheck, Wrench } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useAuth } from '../../auth/context';
import { systemData } from '../../config/services';
import { useAlerts } from '../../data/derive';
import { useDashboard } from '../../data/context';
import { useActiveSection } from '../../lib/hooks';
import { StatusDot } from '../ui/StatusDot';
import { ThemeSwitch } from '../ui/ThemeSwitch';
import type { Tone } from '../../lib/format';

const NAV: { id: string; label: string; icon: LucideIcon }[] = [
  { id: 'apercu', label: 'Aperçu', icon: LayoutGrid },
  { id: 'medias', label: 'Médias', icon: Clapperboard },
  { id: 'musique', label: 'Musique', icon: Music },
  { id: 'services', label: 'Services', icon: Layers },
  { id: 'outils', label: 'Outils', icon: Wrench },
  { id: 'veille', label: 'Veille', icon: Newspaper },
  { id: 'infra', label: 'Infrastructure', icon: Server },
];

const healthStyles: Record<Tone, string> = {
  error: 'border-rose-400/25 bg-rose-500/10 text-rose-200',
  warn:  'border-amber-400/25 bg-amber-500/10 text-amber-200',
  ok:    'border-emerald-400/25 bg-emerald-500/10 text-emerald-200',
  idle:  '',
};

function useHealth(): [Tone, string] {
  const alerts = useAlerts();
  const errors = alerts.filter((a) => a.level === 'error').length;
  const warnings = alerts.filter((a) => a.level === 'warn').length;
  return errors > 0
    ? ['error', `${errors} incident${errors > 1 ? 's' : ''}`]
    : warnings > 0
      ? ['warn', `${warnings} avertissement${warnings > 1 ? 's' : ''}`]
      : ['ok', 'Opérationnel'];
}

function HealthPill({ className = '' }: { className?: string }) {
  const [tone, text] = useHealth();
  return (
    <a href="#apercu" className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors hover:brightness-110 ${healthStyles[tone]} ${className}`}>
      <StatusDot tone={tone} pulse />
      {text}
    </a>
  );
}

function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <a href="#apercu" className="flex shrink-0 items-center gap-3">
      <span className={`grid place-items-center bg-gradient-to-br from-cyan-400 via-violet-500 to-fuchsia-500 shadow-lg shadow-violet-500/30 ${compact ? 'h-8 w-8 rounded-xl' : 'h-10 w-10 rounded-2xl'}`}>
        <LayoutDashboard className={`text-snow ${compact ? 'h-4 w-4' : 'h-5 w-5'}`} aria-hidden />
      </span>
      <span className="leading-tight">
        <span className="block font-display text-sm font-bold tracking-[0.18em] text-white">MEDIAHUB</span>
        {!compact && <span className="block text-xs text-slate-500">Centre de contrôle</span>}
      </span>
    </a>
  );
}

function LogoutButton() {
  const { logout } = useAuth();
  return (
    <button
      type="button"
      onClick={() => void logout()}
      className="grid h-8 w-8 place-items-center rounded-full border border-white/[0.08] bg-white/[0.04] text-slate-400 transition-colors hover:border-rose-400/40 hover:text-rose-300"
      aria-label="Se déconnecter"
      title="Se déconnecter"
    >
      <LogOut className="h-4 w-4" aria-hidden />
    </button>
  );
}

// Desktop: floating sidebar. Below lg: sticky top bar with scrollable section pills.
export function CommandBar() {
  const active = useActiveSection(NAV.map((n) => n.id));
  const { docker } = useDashboard();
  const containers = docker.data;
  const running = containers?.filter((c) => c.state === 'running').length;

  return (
    <>
      <aside className="glass fixed inset-y-4 left-4 z-50 hidden w-64 flex-col rounded-[1.75rem] p-5 lg:flex">
        <Logo />

        <nav aria-label="Sections" className="mt-10">
          <p className="eyebrow mb-3 px-3">Navigation</p>
          <ul className="space-y-1">
            {NAV.map(({ id, label, icon: Icon }) => {
              const current = active === id;
              return (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    aria-current={current ? 'true' : undefined}
                    className={`group relative flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-medium transition-colors ${
                      current ? 'bg-white/[0.08] text-white' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                    }`}
                  >
                    {current && <span aria-hidden className="absolute inset-y-2 left-0 w-1 rounded-full bg-gradient-to-b from-cyan-400 to-violet-500" />}
                    <Icon className={`h-[18px] w-[18px] ${current ? 'text-violet-300' : ''}`} aria-hidden />
                    {label}
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="mt-auto space-y-3">
          <div className="well space-y-3 p-4">
            <p className="eyebrow">Serveur</p>
            <HealthPill className="w-full justify-center" />
            <dl className="space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-1.5 text-slate-500"><Boxes className="h-3.5 w-3.5" aria-hidden />Conteneurs</dt>
                <dd className="font-semibold tabular-nums text-slate-200">{running ?? '—'}<span className="font-normal text-slate-500">/{containers?.length ?? '—'}</span></dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-1.5 text-slate-500"><ShieldCheck className="h-3.5 w-3.5" aria-hidden />IP VPN</dt>
                <dd className="font-mono text-cyan-300">{systemData.ip}</dd>
              </div>
            </dl>
          </div>
          <div className="flex items-center justify-between px-1">
            <ThemeSwitch />
            <LogoutButton />
          </div>
        </div>
      </aside>

      <header className="sticky top-0 z-50 border-b border-white/[0.06] bg-background/75 backdrop-blur-2xl lg:hidden">
        <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
          <Logo compact />
          <div className="ml-auto flex items-center gap-2">
            <HealthPill className="hidden sm:flex" />
            <ThemeSwitch />
            <LogoutButton />
          </div>
        </div>
        <nav aria-label="Sections" className="px-4 pb-3 sm:px-6">
          <ul className="flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
            {NAV.map(({ id, label, icon: Icon }) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  aria-current={active === id ? 'true' : undefined}
                  className={`flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                    active === id ? 'border-violet-400/30 bg-violet-500/15 text-white' : 'border-white/[0.06] bg-white/[0.03] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </header>
    </>
  );
}
