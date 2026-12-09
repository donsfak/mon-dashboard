import { useDashboard } from '../../data/context';
import { useLiveServices } from '../../data/derive';
import type { ServiceHealth } from '../../data/derive';
import { greeting } from '../../lib/format';
import { useNow } from '../../lib/hooks';
import type { Tone } from '../../lib/format';
import { StatusDot } from '../ui/StatusDot';
import { Tile } from '../ui/Tile';

const healthTone: Record<ServiceHealth, Tone> = { running: 'ok', stopped: 'error', unknown: 'idle' };

function HeroStat({ label, value }: { label: string; value: number | null | undefined }) {
  return (
    <div className="rounded-2xl border border-white/[0.06] bg-white/[0.03] px-3 py-3">
      <dd className="font-display text-2xl font-semibold tabular-nums text-white">{value ?? '—'}</dd>
      <dt className="mt-0.5 text-[11px] leading-tight text-slate-500">{label}</dt>
    </div>
  );
}

export function HeroTile({ className = '' }: { className?: string }) {
  const now = useNow(1000);
  const { docker, tailscale, gmail } = useDashboard();
  const live = useLiveServices();

  const running = docker.data?.filter((c) => c.state === 'running').length;
  const online = tailscale.data?.filter((d) => d.status === 'online').length;
  const connectedInboxes = gmail.data?.filter((i) => i.configured) ?? [];
  const unread = connectedInboxes.length > 0 ? connectedInboxes.reduce((sum, i) => sum + i.count, 0) : null;

  return (
    <Tile className={`flex flex-col justify-between p-6 sm:p-7 ${className}`}>
      {/* Decorative glow */}
      <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-gradient-to-br from-cyan-400/25 to-violet-500/20 blur-3xl" />

      <div className="relative">
        <p className="eyebrow">{greeting(now)}</p>
        <p className="mt-3 flex items-baseline gap-2" aria-live="off">
          <time
            dateTime={now.toISOString()}
            className="font-display text-7xl font-semibold leading-none tracking-tighter text-white tabular-nums sm:text-8xl"
          >
            {now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
          </time>
          <span className="font-mono text-lg text-slate-500 tabular-nums">{String(now.getSeconds()).padStart(2, '0')}</span>
        </p>
        <p className="mt-3 capitalize text-slate-400">
          {now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        </p>
      </div>

      {/* At-a-glance stack status — fills the hero with live signal rather than decoration */}
      <div className="relative mt-8">
        <p className="eyebrow mb-2.5">Stack multimédia</p>
        <ul className="flex flex-wrap gap-1.5">
          {live.map((s) => (
            <li key={s.title}>
              <a
                href={s.href}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1.5 rounded-full border border-white/[0.07] bg-white/[0.03] px-2.5 py-1 text-xs text-slate-300 transition-colors hover:border-white/[0.15] hover:text-white"
              >
                <StatusDot tone={healthTone[s.health]} />
                {s.title}
              </a>
            </li>
          ))}
        </ul>
      </div>

      <dl className="relative mt-6 grid grid-cols-3 gap-2.5">
        <HeroStat label="conteneurs actifs" value={running} />
        <HeroStat label="appareils VPN en ligne" value={online} />
        <HeroStat label="mails non lus" value={unread} />
      </dl>
    </Tile>
  );
}
