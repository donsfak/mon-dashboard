import { Cpu } from 'lucide-react';
import { useDashboard } from '../../data/context';
import { Gauge } from '../ui/Gauge';
import { StateMessage } from '../ui/StateMessage';
import { Tile, TileHeader } from '../ui/Tile';

const DISK_ACCENTS = ['orange', 'violet', 'rose'] as const;

export function SystemTile({ className = '' }: { className?: string }) {
  const { resources } = useDashboard();
  const r = resources.data;

  return (
    <Tile className={`flex flex-col ${className}`}>
      <TileHeader
        icon={Cpu}
        accent="cyan"
        title="Ressources"
        meta={r && <span className="truncate" title={r.os}>{[r.os, r.uptime && `up ${r.uptime}`].filter(Boolean).join(' · ')}</span>}
        source={resources}
      />
      {!r ? (
        <StateMessage state={resources.state} service="Ressources système" compact />
      ) : (
        <div className="grid flex-1 grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-3">
          {[
            { key: 'cpu', label: 'CPU', percent: r.cpu, accent: 'cyan' as const, sub: 'charge' },
            { key: 'ram', label: 'RAM', percent: r.ram.percent, accent: 'emerald' as const, sub: `${r.ram.usedGb}/${r.ram.totalGb} Go` },
            ...r.disks.map((d, i) => ({ key: d.path, label: d.label, percent: d.percent, accent: DISK_ACCENTS[i % DISK_ACCENTS.length], sub: `${d.usedGb}/${d.totalGb} Go` })),
          ].map((g) => (
            <div key={g.key} className="well grid place-items-center px-2 py-4">
              <Gauge label={g.label} percent={g.percent} accent={g.accent} sub={g.sub} size={84} />
            </div>
          ))}
        </div>
      )}
    </Tile>
  );
}
