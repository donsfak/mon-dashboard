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

function ServiceTile({ svc, featured }: { svc: LiveService; featured: boolean }) {
  const h = health[svc.health];
  return (
    <motion.a
      variants={fadeUp}
      href={svc.href}
      target="_blank"
      rel="noreferrer"
      className={`tile tile-interactive group flex flex-col gap-5 ${featured ? 'sm:col-span-2' : ''}`}
    >
      {featured && <div aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-violet-500/20 blur-3xl" />}

      <div className="relative flex items-start justify-between gap-3">
        <IconChip icon={svc.icon} accent={svc.health === 'stopped' ? 'rose' : featured ? 'violet' : 'cyan'} size="lg" />
        <div className="flex flex-col items-end gap-1.5">
          <span className="flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-xs text-slate-300">
            <StatusDot tone={h.tone} pulse={svc.health === 'running'} />
            {h.label}
          </span>
          {svc.updateAvailable === true && (
            <span className="flex items-center gap-1 rounded-full bg-amber-400/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 ring-1 ring-inset ring-amber-400/30">
              <CircleArrowUp className="h-3 w-3" aria-hidden />
              Mise à jour
            </span>
          )}
        </div>
      </div>

      <div className="relative">
        <h3 className={`flex items-center gap-1.5 font-display font-semibold tracking-tight text-white ${featured ? 'text-2xl' : 'text-lg'}`}>
          {svc.title}
          <ArrowUpRight className="h-4 w-4 -translate-x-1 text-violet-300 opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" aria-hidden />
        </h3>
        <p className="text-sm text-slate-400">{svc.description}</p>
      </div>

      <dl className="relative mt-auto space-y-1.5 border-t border-white/[0.06] pt-4 text-sm">
        {svc.stats.length === 0 ? (
          <p className="text-slate-500">Pas de données en direct</p>
        ) : svc.stats.map((s) => (
          <div key={s.label} className="flex justify-between gap-2">
            <dt className="text-slate-500">{s.label}</dt>
            <dd className="truncate text-right font-medium text-slate-200">{s.value}</dd>
          </div>
        ))}
      </dl>
    </motion.a>
  );
}

export function ServicesGrid() {
  const live = useLiveServices();
  // When one card is missing to fill the last row of four, the first service spans two columns
  const featureFirst = (live.length + 1) % 4 === 0;
  return (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
      {live.map((svc, i) => <ServiceTile key={svc.title} svc={svc} featured={featureFirst && i === 0} />)}
    </div>
  );
}
