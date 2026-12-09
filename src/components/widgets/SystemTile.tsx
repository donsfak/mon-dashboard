import { Cpu } from 'lucide-react';
import { useDashboard } from '../../data/context';
import { Gauge } from '../ui/Gauge';
import { StateMessage } from '../ui/StateMessage';
import { Tile, TileHeader } from '../ui/Tile';

const DISK_COLORS = ['#f59e0b', '#a78bfa', '#fb7185'];

export function SystemTile({ className = '' }: { className?: string }) {
  const { resources } = useDashboard();
  const r = resources.data;

  return (
    <Tile className={className}>
      <TileHeader icon={Cpu} accent="cyan" title="Ressources" meta={r?.uptime ? `up ${r.uptime}` : undefined} />
      {!r ? (
        <StateMessage state={resources.state} service="Ressources système" compact />
      ) : (
        <>
          <div className="flex flex-wrap justify-around gap-x-2 gap-y-4">
            <Gauge label="CPU" percent={r.cpu} color="#22d3ee" sub="charge" size={68} />
            <Gauge label="RAM" percent={r.ram.percent} color="#34d399" sub={`${r.ram.usedGb}/${r.ram.totalGb} Go`} size={68} />
            {r.disks.map((d, i) => (
              <Gauge key={d.path} label={d.label} percent={d.percent} color={DISK_COLORS[i % DISK_COLORS.length]} sub={`${d.usedGb}/${d.totalGb} Go`} size={68} />
            ))}
          </div>
          {r.os && <p className="mt-4 truncate border-t border-white/[0.06] pt-3 text-xs text-slate-500" title={r.os}>{r.os}</p>}
        </>
      )}
    </Tile>
  );
}
