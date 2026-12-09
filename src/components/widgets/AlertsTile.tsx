import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUpRight, CircleAlert, CircleCheck, TriangleAlert, Radar } from 'lucide-react';
import { useAlerts } from '../../data/derive';
import type { AlertLevel } from '../../data/derive';
import { Tile, TileHeader } from '../ui/Tile';

const levelStyle: Record<AlertLevel, { icon: typeof CircleAlert; row: string; glyph: string }> = {
  error: { icon: CircleAlert,   row: 'border-rose-400/20 bg-rose-500/[0.06]',   glyph: 'text-rose-300' },
  warn:  { icon: TriangleAlert, row: 'border-amber-400/20 bg-amber-500/[0.06]', glyph: 'text-amber-300' },
  info:  { icon: ArrowUpRight,  row: 'border-white/[0.07] bg-white/[0.02]',     glyph: 'text-cyan-300' },
};

export function AlertsTile({ className = '' }: { className?: string }) {
  const alerts = useAlerts();

  return (
    <Tile className={`flex flex-col ${className}`}>
      <TileHeader
        icon={Radar}
        accent="violet"
        title="À surveiller"
        meta={alerts.length > 0 ? <span className="tabular-nums">{alerts.length} signal{alerts.length > 1 ? 'aux' : ''}</span> : undefined}
      />
      {alerts.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 py-6 text-center">
          <CircleCheck className="h-9 w-9 text-emerald-300 drop-shadow-[0_0_14px_rgb(52_211_153/0.5)]" aria-hidden />
          <p className="text-sm font-medium text-slate-200">Tout est opérationnel</p>
          <p className="text-xs text-slate-500">Aucun incident sur les services surveillés.</p>
        </div>
      ) : (
        <ul className="-mr-2 max-h-80 space-y-2 overflow-y-auto pr-2">
          <AnimatePresence initial={false}>
            {alerts.map((a) => {
              const { icon: Icon, row, glyph } = levelStyle[a.level];
              return (
                <motion.li
                  key={a.id}
                  layout
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 8 }}
                  className={`flex items-start gap-3 rounded-2xl border px-3.5 py-2.5 ${row}`}
                >
                  <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${glyph}`} aria-hidden />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-100">{a.title}</p>
                    {a.detail && <p className="truncate text-xs text-slate-500" title={a.detail}>{a.detail}</p>}
                  </div>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}
    </Tile>
  );
}
