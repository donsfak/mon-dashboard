import { motion } from 'framer-motion';
import { ArrowUpRight, CircleArrowUp } from 'lucide-react';
import { useLiveServices } from '../../data/derive';
import type { LiveService, ServiceHealth } from '../../data/derive';
import type { Tone } from '../../lib/format';
import { fadeUp } from '../ui/motion';
import { StatusDot } from '../ui/StatusDot';
import { IconChip } from '../ui/Tile';

const health: Record<ServiceHealth, { tone: Tone; label: string }> = {
  running: { tone: 'ok',    label: 'Actif' },
  stopped: { tone: 'error', label: 'Arrêté' },
  unknown: { tone: 'idle',  label: 'Inconnu' },
};

function ServiceTile({ svc }: { svc: LiveService }) {
  const h = health[svc.health];
  return (
    <motion.a
      variants={fadeUp}
      href={svc.href}
      target="_blank"
      rel="noreferrer"
      className="tile tile-interactive group flex flex-col gap-4"
    >
      <div className="flex items-start justify-between">
        <IconChip icon={svc.icon} accent={svc.health === 'stopped' ? 'rose' : 'cyan'} size="lg" />
        <span className="flex items-center gap-1.5 rounded-full border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 text-[11px] text-slate-300">
          <StatusDot tone={h.tone} pulse={svc.health === 'running'} />
          {h.label}
        </span>
      </div>

      <div>
        <h3 className="flex items-center gap-1.5 font-display text-base font-semibold text-white">
          {svc.title}
          <ArrowUpRight className="h-3.5 w-3.5 -translate-x-1 text-slate-500 opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" aria-hidden />
        </h3>
        <p className="text-xs text-slate-500">{svc.description}</p>
      </div>

      <dl className="mt-auto space-y-1 border-t border-white/[0.06] pt-3 text-xs">
        {svc.stats.length === 0 ? (
          <p className="text-slate-600">Pas de données en direct</p>
        ) : svc.stats.map((s) => (
          <div key={s.label} className="flex justify-between gap-2">
            <dt className="text-slate-500">{s.label}</dt>
            <dd className="truncate text-right font-medium text-slate-200">{s.value}</dd>
          </div>
        ))}
      </dl>

      {svc.updateAvailable === true && (
        <span className="absolute right-4 top-14 flex items-center gap-1 rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200 ring-1 ring-inset ring-amber-400/30">
          <CircleArrowUp className="h-3 w-3" aria-hidden />
          Mise à jour
        </span>
      )}
    </motion.a>
  );
}

export function ServicesGrid() {
  const live = useLiveServices();
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {live.map((svc) => <ServiceTile key={svc.title} svc={svc} />)}
    </div>
  );
}
