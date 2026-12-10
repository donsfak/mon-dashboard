import { Boxes, Layers, Mail, Network } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useDashboard } from '../../data/context';
import { useLiveServices } from '../../data/derive';
import type { ServiceHealth } from '../../data/derive';
import { greeting } from '../../lib/format';
import { useNow } from '../../lib/hooks';
import type { Tone } from '../../lib/format';
import { StatusDot } from '../ui/StatusDot';
import { Tile } from '../ui/Tile';

const healthTone: Record<ServiceHealth, Tone> = { running: 'ok', stopped: 'error', unknown: 'idle' };

function HeroStat({ icon: Icon, label, value, total }: { icon: LucideIcon; label: string; value: number | null | undefined; total?: number }) {
  return (
    <div className="well flex items-center gap-3 px-4 py-3">
      <Icon className="h-[18px] w-[18px] shrink-0 text-violet-300" aria-hidden />
      <div className="min-w-0">
        <dd className="font-display text-xl font-semibold leading-tight tabular-nums text-white">
          {value ?? '—'}{total != null && <span className="text-sm font-normal text-slate-500">/{total}</span>}
        </dd>
        <dt className="truncate text-xs text-slate-400">{label}</dt>
      </div>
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
  const servicesUp = live.filter((s) => s.health === 'running').length;

  return (
    <Tile className={`flex flex-col gap-7 p-6 sm:p-8 ${className}`}>
      {/* Decorative aurora */}
      <div aria-hidden className="pointer-events-none absolute -left-20 -top-28 h-72 w-72 rounded-full bg-cyan-400/20 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -right-16 -top-10 h-64 w-64 rounded-full bg-violet-500/25 blur-3xl" />

      <div className="relative flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="eyebrow">{greeting(now)}</p>
          <p className="mt-3 flex items-baseline gap-2" aria-live="off">
            <time
              dateTime={now.toISOString()}
              className="text-gradient font-display text-7xl font-semibold leading-none tracking-tighter tabular-nums sm:text-8xl"
            >
              {now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
            </time>
            <span className="font-mono text-xl text-slate-500 tabular-nums">{String(now.getSeconds()).padStart(2, '0')}</span>
          </p>
          <p className="mt-3 text-base capitalize text-slate-400">
            {now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
        </div>

        <dl className="grid w-full grid-cols-2 gap-3 sm:w-auto sm:min-w-[22rem]">
          <HeroStat icon={Layers} label="services actifs" value={servicesUp} total={live.length} />
          <HeroStat icon={Boxes} label="conteneurs actifs" value={running} />
          <HeroStat icon={Network} label="appareils VPN" value={online} />
          <HeroStat icon={Mail} label="mails non lus" value={unread} />
        </dl>
      </div>

      {/* At-a-glance stack status — live signal rather than decoration */}
      <div className="relative mt-auto border-t border-white/[0.06] pt-5">
        <p className="eyebrow mb-3">Stack multimédia</p>
        <ul className="flex flex-wrap gap-2">
          {live.map((s) => (
            <li key={s.title}>
              <a
                href={s.href}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-sm text-slate-300 transition-colors hover:border-violet-400/40 hover:text-white"
              >
                <StatusDot tone={healthTone[s.health]} />
                {s.title}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </Tile>
  );
}
