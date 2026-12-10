import { ArrowDown, ArrowUp, Gauge as GaugeIcon, Loader2, RefreshCw, Signal } from 'lucide-react';
import { useDashboard } from '../../data/context';
import { useInternetSpeed } from '../../data/useInternetSpeed';
import { latencyTone, timeAgo } from '../../lib/format';
import type { Tone } from '../../lib/format';
import { StateMessage } from '../ui/StateMessage';
import { StatusDot } from '../ui/StatusDot';
import { Tile, TileHeader } from '../ui/Tile';

const toneText: Record<Tone, string> = {
  ok: 'text-emerald-300', warn: 'text-amber-300', error: 'text-rose-300', idle: 'text-slate-500',
};
const toneBar: Record<Tone, string> = {
  ok: 'from-emerald-400 to-cyan-400', warn: 'from-amber-400 to-orange-400', error: 'from-rose-500 to-orange-500', idle: 'from-slate-600 to-slate-600',
};

export function NetworkTile({ className = '' }: { className?: string }) {
  const { ping } = useDashboard();
  const { speed, testedAt, running, failed, measure } = useInternetSpeed();

  return (
    <Tile className={`flex flex-col ${className}`}>
      <TileHeader
        icon={Signal}
        accent="orange"
        title="Connexion"
        meta={
          <button
            type="button"
            onClick={() => void ping.refresh()}
            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-white/10 hover:text-slate-200"
            aria-label="Rafraîchir la latence"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        }
      />

      {/* Latency to public DNS */}
      {ping.state !== 'ok' || !ping.data ? (
        <StateMessage state={ping.state} service="Mesure de latence" compact />
      ) : (
        <ul className="space-y-4">
          {Object.entries(ping.data).map(([key, p]) => {
            const tone = p.success ? latencyTone(p.avgLatency) : 'error';
            const width = p.success && p.avgLatency != null ? Math.max(6, Math.min(100, (p.avgLatency / 150) * 100)) : 100;
            return (
              <li key={key}>
                <div className="mb-1.5 flex items-center justify-between text-sm">
                  <span className="flex items-center gap-2 text-slate-300">
                    <StatusDot tone={tone} />
                    {p.name}
                    <span className="font-mono text-[11px] text-slate-500">{p.host}</span>
                  </span>
                  <span className={`font-mono font-medium tabular-nums ${toneText[tone]}`}>
                    {p.success ? `${p.avgLatency} ms` : 'hors ligne'}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                  <div className={`h-full rounded-full bg-gradient-to-r ${toneBar[tone]}`} style={{ width: `${width}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* On-demand speedtest */}
      <div className="mt-auto pt-5">
        <div className="well p-3.5">
          <div className="grid grid-cols-3 gap-2 text-center">
            {[
              { icon: ArrowDown, label: 'Descendant', value: speed?.download, unit: 'Mbps', color: 'text-cyan-300' },
              { icon: ArrowUp,   label: 'Montant',    value: speed?.upload,   unit: 'Mbps', color: 'text-emerald-300' },
              { icon: GaugeIcon, label: 'Ping',       value: speed?.latency,  unit: 'ms',   color: 'text-amber-300' },
            ].map(({ icon: I, label, value, unit, color }) => (
              <div key={label}>
                <p className={`font-display text-xl font-semibold tabular-nums ${running ? 'animate-pulse text-slate-600' : 'text-white'}`}>
                  {value ?? '—'}<span className="ml-0.5 text-[11px] font-normal text-slate-500">{unit}</span>
                </p>
                <p className="flex items-center justify-center gap-1 text-[11px] text-slate-500"><I className={`h-3 w-3 ${color}`} aria-hidden />{label}</p>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void measure()}
            disabled={running}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500/20 to-violet-500/20 py-2.5 text-sm font-medium text-slate-100 ring-1 ring-inset ring-white/[0.08] transition-[filter] hover:brightness-125 disabled:cursor-wait disabled:opacity-70"
          >
            {running ? <><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />Test en cours… (~30 s)</> : 'Lancer un speedtest'}
          </button>
          <p className="mt-2 truncate text-center text-[11px] text-slate-500">
            {failed ? <span className="text-rose-300">{failed}</span>
              : testedAt ? `${timeAgo(testedAt)}${speed?.server ? ` · ${speed.server}` : ''}`
              : 'Aucun test récent'}
          </p>
        </div>
      </div>
    </Tile>
  );
}
