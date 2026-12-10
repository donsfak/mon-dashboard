import { LayoutDashboard, LogOut, Moon, ShieldCheck, Sun } from 'lucide-react';
import { useAuth } from '../../auth/context';
import { systemData } from '../../config/services';
import { useAlerts } from '../../data/derive';
import { useDashboard } from '../../data/context';
import { useActiveSection } from '../../lib/hooks';
import { useTheme } from '../../lib/theme';
import { StatusDot } from '../ui/StatusDot';
import type { Tone } from '../../lib/format';

const NAV = [
  { id: 'apercu', label: 'Aperçu' },
  { id: 'medias', label: 'Médias' },
  { id: 'services', label: 'Services' },
  { id: 'infra', label: 'Infrastructure' },
];

function ThemeToggle() {
  const { theme, toggle } = useTheme();
  const label = theme === 'light' ? 'Passer au thème sombre' : 'Passer au thème clair';
  const Icon = theme === 'light' ? Moon : Sun;

  return (
    <button
      type="button"
      onClick={toggle}
      className="grid h-7 w-7 place-items-center rounded-full border border-white/[0.06] bg-white/[0.03] text-slate-400 transition-colors hover:border-white/[0.15] hover:text-white"
      aria-label={label}
      title={label}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden />
    </button>
  );
}

function HealthPill() {
  const alerts = useAlerts();
  const errors = alerts.filter((a) => a.level === 'error').length;
  const warnings = alerts.filter((a) => a.level === 'warn').length;

  const [tone, text]: [Tone, string] = errors > 0
    ? ['error', `${errors} incident${errors > 1 ? 's' : ''}`]
    : warnings > 0
      ? ['warn', `${warnings} avertissement${warnings > 1 ? 's' : ''}`]
      : ['ok', 'Opérationnel'];

  const styles: Record<Tone, string> = {
    error: 'border-rose-400/25 bg-rose-500/10 text-rose-200',
    warn:  'border-amber-400/25 bg-amber-500/10 text-amber-200',
    ok:    'border-emerald-400/25 bg-emerald-500/10 text-emerald-200',
    idle:  '',
  };

  return (
    <a href="#apercu" className={`flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium transition-colors hover:brightness-125 ${styles[tone]}`}>
      <StatusDot tone={tone} pulse />
      {text}
    </a>
  );
}

export function CommandBar() {
  const active = useActiveSection(NAV.map((n) => n.id));
  const { logout } = useAuth();
  const { docker } = useDashboard();
  const running = docker.data?.filter((c) => c.state === 'running').length;

  return (
    <header className="sticky top-0 z-50 border-b border-white/[0.06] bg-background/70 backdrop-blur-2xl">
      <div className="mx-auto flex h-14 max-w-[1400px] items-center gap-4 px-4 sm:px-6 lg:px-8">
        <a href="#apercu" className="flex shrink-0 items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-xl bg-gradient-to-br from-cyan-400 to-violet-500 shadow-lg shadow-cyan-500/20">
            <LayoutDashboard className="h-4 w-4 text-snow" aria-hidden />
          </span>
          <span className="hidden font-display text-sm font-bold tracking-[0.2em] text-white sm:inline">MEDIAHUB</span>
        </a>

        <nav aria-label="Sections" className="flex min-w-0 flex-1 justify-center">
          <ul className="flex gap-1 overflow-x-auto rounded-full border border-white/[0.06] bg-white/[0.03] p-1 [scrollbar-width:none]">
            {NAV.map(({ id, label }) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  aria-current={active === id ? 'true' : undefined}
                  className={`block whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    active === id ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          <HealthPill />
          {running != null && (
            <span className="hidden rounded-full border border-white/[0.06] bg-white/[0.03] px-3 py-1 text-xs text-slate-400 lg:inline">
              <span className="font-semibold text-white tabular-nums">{running}</span> conteneurs
            </span>
          )}
          <span className="hidden items-center gap-1.5 rounded-full border border-cyan-400/20 bg-cyan-500/10 px-3 py-1 font-mono text-xs text-cyan-200 md:flex">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
            {systemData.ip}
          </span>
          <ThemeToggle />
          <button
            type="button"
            onClick={() => void logout()}
            className="grid h-7 w-7 place-items-center rounded-full border border-white/[0.06] bg-white/[0.03] text-slate-400 transition-colors hover:border-white/[0.15] hover:text-white"
            aria-label="Se déconnecter"
            title="Se déconnecter"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      </div>
    </header>
  );
}
