import { useMemo, useState } from 'react';
import { Boxes, Laptop, Monitor, Network, Server, Smartphone } from 'lucide-react';
import { systemData } from '../../config/services';
import { useDashboard } from '../../data/context';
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

export function DockerTile({ className = '' }: { className?: string }) {
  const { docker } = useDashboard();
  const [filter, setFilter] = useState<DockerFilter>('all');
  const containers = useMemo(() => docker.data ?? [], [docker.data]);

  const running = containers.filter((c) => c.state === 'running').length;
  const stopped = containers.length - running;

  // Problems first, then alphabetical — the eye lands on what needs attention
  const shown = useMemo(() => containers
    .filter((c) => filter === 'all' || (filter === 'running' ? c.state === 'running' : c.state !== 'running'))
    .sort((a, b) => Number(a.state === 'running') - Number(b.state === 'running') || a.name.localeCompare(b.name)),
  [containers, filter]);

  const filters: { id: DockerFilter; label: string; count: number }[] = [
    { id: 'all', label: 'Tous', count: containers.length },
    { id: 'running', label: 'Actifs', count: running },
    { id: 'stopped', label: 'Arrêtés', count: stopped },
  ];

  return (
    <Tile className={className}>
      <TileHeader icon={Boxes} accent="cyan" title="Conteneurs Docker" />
      {docker.state !== 'ok' ? (
        <StateMessage state={docker.state} service="Docker" />
      ) : (
        <>
          <div className="mb-4 flex gap-1.5" role="tablist" aria-label="Filtrer les conteneurs">
            {filters.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  filter === f.id ? 'bg-white/10 text-white' : 'text-slate-500 hover:bg-white/[0.05] hover:text-slate-300'
                }`}
              >
                {f.label} <span className="tabular-nums text-slate-500">{f.count}</span>
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <EmptyMessage>Aucun conteneur dans cette catégorie</EmptyMessage>
          ) : (
            <ul className="grid max-h-[26rem] grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
              {shown.map((c) => (
                <li key={c.id} className="flex min-w-0 items-center gap-3 rounded-2xl border border-white/[0.05] bg-white/[0.02] px-3 py-2.5 transition-colors hover:border-white/[0.1] hover:bg-white/[0.04]">
                  <StatusDot tone={containerTone(c.state)} label={c.state} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-200" title={c.image}>{c.name}</p>
                    <p className="truncate text-[11px] text-slate-500" title={c.status}>{dockerStatusFr(c.status)}</p>
                  </div>
                  {c.port && <span className="shrink-0 font-mono text-[10px] text-slate-500">:{c.port}</span>}
                </li>
              ))}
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
  const text = !status ? '…' : status.configured === false ? 'Non configuré' : status.active ? 'Opérationnel' : 'Hors ligne';
  return (
    <li className="flex items-center justify-between gap-3 py-2.5">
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
      <TileHeader icon={Server} accent="emerald" title="Plateforme" />
      {status.state === 'error' || status.state === 'unconfigured' ? (
        <StateMessage state={status.state} service="État système" compact />
      ) : (
        <ul className="divide-y divide-white/[0.05]">
          <StatusRow label="Docker" status={docker} detail={docker?.active ? `${docker.running}/${docker.total} conteneurs` : undefined} />
          <StatusRow label="Tailscale VPN" status={s?.tailscale} />
          <StatusRow label="Real-Debrid" status={s?.realDebrid} />
        </ul>
      )}
      <dl className="mt-3 grid grid-cols-3 gap-3 border-t border-white/[0.06] pt-3 text-xs">
        {[
          { label: 'Système', value: resources.data?.os ?? '—' },
          { label: 'Uptime',  value: resources.data?.uptime ?? '—' },
          { label: 'IP VPN',  value: systemData.ip, mono: true },
        ].map(({ label, value, mono }) => (
          <div key={label} className="min-w-0">
            <dt className="text-slate-500">{label}</dt>
            <dd className={`mt-0.5 truncate font-medium ${mono ? 'font-mono text-cyan-300' : 'text-slate-200'}`} title={value}>{value}</dd>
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
        meta={tailscale.state === 'ok' ? <span className="tabular-nums">{online}/{devices.length} en ligne</span> : undefined}
      />
      {tailscale.state !== 'ok' ? (
        <StateMessage state={tailscale.state} service="Tailscale" />
      ) : devices.length === 0 ? (
        <EmptyMessage>Aucun appareil</EmptyMessage>
      ) : (
        <ul className="max-h-72 space-y-1 overflow-y-auto pr-1">
          {devices.map((d) => {
            const Icon = deviceIcon(d.os);
            return (
              <li key={d.id} className="flex items-center gap-3 rounded-xl px-2.5 py-2 transition-colors hover:bg-white/[0.04]">
                <Icon className={`h-4 w-4 shrink-0 ${d.status === 'online' ? 'text-slate-300' : 'text-slate-600'}`} aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-sm ${d.status === 'online' ? 'text-slate-200' : 'text-slate-500'}`}>{d.name}</p>
                  <p className="font-mono text-[10px] text-slate-500">{d.ip}</p>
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
