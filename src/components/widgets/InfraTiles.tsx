import { useMemo, useState } from 'react';
import { ArrowUpRight, Box, Boxes, Laptop, Monitor, Network, Search, Server, Smartphone } from 'lucide-react';
import { systemData } from '../../config/services';
import { useDashboard } from '../../data/context';
import { blocking } from '../../lib/api';
import { dockerStatusFr } from '../../lib/format';
import type { Tone } from '../../lib/format';
import type { SvcStatus } from '../../types';
import { EmptyMessage, StateMessage } from '../ui/StateMessage';
import { StatusDot } from '../ui/StatusDot';
import { Tile, TileHeader } from '../ui/Tile';

// ── Docker ─────────────────────────────────────────────────────────────────

type DockerFilter = 'all' | 'running' | 'stopped';

const containerTone = (state: string): Tone =>
  state === 'running' ? 'ok' : state === 'paused' || state === 'restarting' ? 'warn' : 'error';

const STATE_LABELS: Record<string, string> = {
  running: 'Actif', exited: 'Arrêté', paused: 'En pause', restarting: 'Redémarrage', created: 'Créé', dead: 'Mort',
};

const toneStyles: Record<Tone, { chip: string; row: string; pill: string }> = {
  ok:    { chip: 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/20', row: '', pill: 'bg-emerald-500/10 text-emerald-300' },
  warn:  { chip: 'bg-amber-400/10 text-amber-300 ring-amber-400/20', row: 'bg-amber-500/[0.04]', pill: 'bg-amber-500/10 text-amber-300' },
  error: { chip: 'bg-rose-400/10 text-rose-300 ring-rose-400/20', row: 'bg-rose-500/[0.05]', pill: 'bg-rose-500/10 text-rose-300' },
  idle:  { chip: 'bg-surface-1 text-slate-400 ring-line-strong', row: '', pill: 'bg-surface-2 text-slate-400' },
};

// "lscr.io/linuxserver/jellyfin:latest" → ["linuxserver/jellyfin", "latest"]
const splitImage = (image: string): [string, string | null] => {
  const name = image.replace(/^[^/]+\.[^/]+\//, '');
  const at = name.lastIndexOf(':');
  return at > 0 && !name.slice(at).includes('/') ? [name.slice(0, at), name.slice(at + 1)] : [name, null];
};

function SummaryStat({ label, value, className }: { label: string; value: number; className: string }) {
  return (
    <div className="well px-4 py-3">
      <dd className={`font-display text-2xl font-semibold leading-tight tabular-nums ${className}`}>{value}</dd>
      <dt className="text-xs text-slate-500">{label}</dt>
    </div>
  );
}

export function DockerTile({ className = '' }: { className?: string }) {
  const { docker } = useDashboard();
  const [filter, setFilter] = useState<DockerFilter>('all');
  const [query, setQuery] = useState('');
  const containers = useMemo(() => docker.data ?? [], [docker.data]);

  const running = containers.filter((c) => c.state === 'running').length;
  const degraded = containers.filter((c) => containerTone(c.state) === 'warn').length;
  const stopped = containers.length - running;
  const pct = (n: number) => (containers.length ? (n / containers.length) * 100 : 0);

  // Problems first, then alphabetical — the eye lands on what needs attention
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return containers
      .filter((c) => filter === 'all' || (filter === 'running' ? c.state === 'running' : c.state !== 'running'))
      .filter((c) => !q || c.name.toLowerCase().includes(q) || c.image.toLowerCase().includes(q))
      .sort((a, b) => Number(a.state === 'running') - Number(b.state === 'running') || a.name.localeCompare(b.name));
  }, [containers, filter, query]);

  const filters: { id: DockerFilter; label: string; count: number }[] = [
    { id: 'all', label: 'Tous', count: containers.length },
    { id: 'running', label: 'Actifs', count: running },
    { id: 'stopped', label: 'Arrêtés', count: stopped },
  ];

  return (
    <Tile className={`flex flex-col ${className}`}>
      <TileHeader
        icon={Boxes}
        accent="cyan"
        title="Conteneurs Docker"
        meta={!blocking(docker) && <span className="rounded-full bg-surface-2 px-2.5 py-0.5 tabular-nums">{running}/{containers.length} actifs</span>}
        source={docker}
      />
      {blocking(docker) ? (
        <StateMessage state={docker.state} service="Docker" />
      ) : (
        <>
          {/* Fleet summary + proportion bar */}
          <dl className="grid grid-cols-3 gap-3">
            <SummaryStat label="Total" value={containers.length} className="text-white" />
            <SummaryStat label="Actifs" value={running} className="text-emerald-300" />
            <SummaryStat label="Arrêtés" value={stopped} className={stopped > 0 ? 'text-rose-300' : 'text-slate-500'} />
          </dl>
          <div
            className="mt-3 flex h-2 gap-0.5 overflow-hidden rounded-full bg-surface-2"
            role="img"
            aria-label={`${running} actifs, ${degraded} dégradés, ${stopped - degraded} arrêtés`}
          >
            <span className="rounded-full bg-linear-to-r/srgb from-emerald-400 to-cyan-400" style={{ width: `${pct(running)}%` }} />
            {degraded > 0 && <span className="rounded-full bg-amber-400" style={{ width: `${pct(degraded)}%` }} />}
            {stopped - degraded > 0 && <span className="rounded-full bg-rose-400" style={{ width: `${pct(stopped - degraded)}%` }} />}
          </div>

          {/* Toolbar */}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <div className="segmented" role="tablist" aria-label="Filtrer les conteneurs">
              {filters.map((f) => (
                <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} onClick={() => setFilter(f.id)}>
                  {f.label} <span className="tabular-nums text-slate-500">{f.count}</span>
                </button>
              ))}
            </div>
            <label className="relative w-full sm:w-56">
              <span className="sr-only">Rechercher un conteneur</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" aria-hidden />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Rechercher…"
                className="w-full rounded-full border border-line-strong bg-surface-1 py-1.5 pl-8 pr-3 text-sm text-white placeholder:text-slate-500 focus:border-violet-400/50 focus:outline-hidden focus:ring-2 focus:ring-violet-400/25"
              />
            </label>
          </div>

          {/* Container list */}
          {shown.length === 0 ? (
            <div className="mt-4"><EmptyMessage>{query ? `Aucun conteneur ne correspond à « ${query} »` : 'Aucun conteneur dans cette catégorie'}</EmptyMessage></div>
          ) : (
            <ul className="well mt-4 max-h-[30rem] flex-1 divide-y divide-line overflow-y-auto">
              {shown.map((c) => {
                const tone = containerTone(c.state);
                const styles = toneStyles[tone];
                const [image, tag] = splitImage(c.image);
                return (
                  <li key={c.id} className={`flex min-w-0 items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-1 ${styles.row}`}>
                    <span className={`relative grid h-9 w-9 shrink-0 place-items-center rounded-xl ring-1 ring-inset ${styles.chip}`}>
                      <Box className="h-4 w-4" aria-hidden />
                      <span className="absolute -right-0.5 -top-0.5"><StatusDot tone={tone} label={STATE_LABELS[c.state] ?? c.state} /></span>
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-100">{c.name}</p>
                      <p className="truncate font-mono text-2xs text-slate-500" title={c.image}>
                        {image}{tag && <span className="text-violet-300/80">:{tag}</span>}
                      </p>
                    </div>
                    <div className="hidden min-w-0 shrink-0 flex-col items-end gap-1 sm:flex">
                      <span className={`rounded-full px-2 py-0.5 text-2xs font-medium ${styles.pill}`}>{STATE_LABELS[c.state] ?? c.state}</span>
                      <span className="max-w-[11rem] truncate text-2xs text-slate-500" title={c.status}>{dockerStatusFr(c.status)}</span>
                    </div>
                    {c.port ? (
                      <a
                        href={`http://${systemData.ip}:${c.port}`}
                        target="_blank"
                        rel="noreferrer"
                        className="flex shrink-0 items-center gap-1 rounded-lg border border-line-strong bg-surface-1 px-2 py-1 font-mono text-2xs text-slate-300 transition-colors hover:border-violet-400/40 hover:text-white"
                        title={`Ouvrir ${c.name} (port ${c.port})`}
                      >
                        :{c.port}<ArrowUpRight className="h-3 w-3" aria-hidden />
                      </a>
                    ) : (
                      <span className="w-[3.75rem] shrink-0" aria-hidden />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </Tile>
  );
}

// ── Platform status ────────────────────────────────────────────────────────

function StatusRow({ label, status, detail }: { label: string; status?: SvcStatus; detail?: string }) {
  const tone: Tone = !status ? 'idle' : status.configured === false ? 'idle' : status.active ? 'ok' : 'error';
  const text = !status ? '…'
    : status.configured === false ? 'Non configuré'
    : status.active ? 'Opérationnel'
    : status.reason === 'auth' ? 'Clé refusée'
    : 'Hors ligne';
  return (
    <li className="flex items-center justify-between gap-3 py-3">
      <span className="flex items-center gap-2.5 text-sm text-slate-200">
        <StatusDot tone={tone} pulse={tone === 'ok'} />
        {label}
      </span>
      <span className="text-right text-xs text-slate-500">{detail ?? text}</span>
    </li>
  );
}

export function PlatformTile({ className = '' }: { className?: string }) {
  const { status, resources } = useDashboard();
  const s = status.data;
  const docker = s?.docker;

  return (
    <Tile className={className}>
      <TileHeader icon={Server} accent="emerald" title="Plateforme" source={status} />
      {/* While loading, the rows show their own placeholders */}
      {status.state !== 'loading' && blocking(status) ? (
        <StateMessage state={status.state} service="État système" compact />
      ) : (
        <ul className="divide-y divide-line">
          <StatusRow label="Docker" status={docker} detail={docker?.active ? `${docker.running}/${docker.total} conteneurs` : undefined} />
          <StatusRow label="Tailscale VPN" status={s?.tailscale} />
          <StatusRow label="Real-Debrid" status={s?.realDebrid} />
        </ul>
      )}
      <dl className="mt-4 grid grid-cols-3 gap-2 text-xs">
        {[
          { label: 'Système', value: resources.data?.os ?? '—' },
          { label: 'Uptime',  value: resources.data?.uptime ?? '—' },
          { label: 'IP VPN',  value: systemData.ip, mono: true },
        ].map(({ label, value, mono }) => (
          <div key={label} className="well min-w-0 px-3 py-2.5">
            <dt className="text-slate-500">{label}</dt>
            <dd className={`mt-1 truncate text-sm font-medium ${mono ? 'font-mono text-cyan-300' : 'text-slate-200'}`} title={value}>{value}</dd>
          </div>
        ))}
      </dl>
    </Tile>
  );
}

// ── Tailscale ──────────────────────────────────────────────────────────────

const deviceIcon = (os: string) => {
  const o = os.toLowerCase();
  if (o === 'ios' || o === 'android') return Smartphone;
  if (o === 'macos' || o === 'windows') return Laptop;
  return Monitor;
};

export function TailscaleTile({ className = '' }: { className?: string }) {
  const { tailscale } = useDashboard();
  const devices = useMemo(
    () => [...(tailscale.data ?? [])].sort((a, b) => Number(b.status === 'online') - Number(a.status === 'online') || a.name.localeCompare(b.name)),
    [tailscale.data]
  );
  const online = devices.filter((d) => d.status === 'online').length;

  return (
    <Tile className={className}>
      <TileHeader
        icon={Network}
        accent="violet"
        title="Réseau Tailscale"
        meta={!blocking(tailscale) ? <span className="tabular-nums">{online}/{devices.length} en ligne</span> : undefined}
        source={tailscale}
      />
      {blocking(tailscale) ? (
        <StateMessage state={tailscale.state} service="Tailscale" />
      ) : devices.length === 0 ? (
        <EmptyMessage>Aucun appareil</EmptyMessage>
      ) : (
        <ul className="max-h-72 space-y-1 overflow-y-auto pr-1">
          {devices.map((d) => {
            const Icon = deviceIcon(d.os);
            return (
              <li key={d.id} className="flex items-center gap-3 rounded-2xl px-2.5 py-2 transition-colors hover:bg-surface-1">
                <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ring-1 ring-inset ${d.status === 'online' ? 'bg-violet-400/10 text-violet-300 ring-violet-400/20' : 'bg-surface-1 text-slate-500 ring-line'}`}>
                  <Icon className="h-4 w-4" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-sm ${d.status === 'online' ? 'text-slate-200' : 'text-slate-500'}`}>{d.name}</p>
                  <p className="font-mono text-2xs text-slate-500">{d.ip}</p>
                </div>
                <StatusDot tone={d.status === 'online' ? 'ok' : 'idle'} label={d.status === 'online' ? 'en ligne' : 'hors ligne'} />
              </li>
            );
          })}
        </ul>
      )}
    </Tile>
  );
}
