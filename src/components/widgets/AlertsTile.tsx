import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUpRight, CircleAlert, CircleCheck, TriangleAlert, Radar } from 'lucide-react';
import { useAlerts } from '../../data/derive';
import type { AlertLevel } from '../../data/derive';
import { Tile, TileHeader } from '../ui/Tile';

const levelStyle: Record<AlertLevel, { icon: typeof CircleAlert; row: string; glyph: string; bar: string }> = {
  error: { icon: CircleAlert,   row: 'border-rose-400/20 bg-rose-500/[0.07]',   glyph: 'text-rose-300',  bar: 'bg-rose-400' },
  warn:  { icon: TriangleAlert, row: 'border-amber-400/20 bg-amber-500/[0.07]', glyph: 'text-amber-300', bar: 'bg-amber-400' },
  info:  { icon: ArrowUpRight,  row: 'border-white/[0.07] bg-white/[0.03]',     glyph: 'text-cyan-300',  bar: 'bg-cyan-400' },
};

export function AlertsTile({ className = '' }: { className?: string }) {
  const alerts = useAlerts();

  return (
    <Tile className={`flex flex-col ${className}`}>
      <TileHeader
        icon={Radar}
        accent="violet"
        title="À surveiller"
        meta={alerts.length > 0 ? <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 tabular-nums">{alerts.length} signal{alerts.length > 1 ? 'aux' : ''}</span> : undefined}
      />
      {alerts.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 py-6 text-center">
          <span className="mb-1 grid h-14 w-14 place-items-center rounded-full bg-emerald-400/10 ring-1 ring-inset ring-emerald-400/25">
            <CircleCheck className="h-7 w-7 text-emerald-300" aria-hidden />
          </span>
          <p className="text-sm font-medium text-slate-200">Tout est opérationnel</p>
          <p className="text-sm text-slate-500">Aucun incident sur les services surveillés.</p>
        </div>
      ) : (
        <ul className="-mr-2 max-h-80 space-y-2 overflow-y-auto pr-2">
          <AnimatePresence initial={false}>
            {alerts.map((a) => {
              const { icon: Icon, row, glyph, bar } = levelStyle[a.level];
              return (
                <motion.li
                  key={a.id}
                  layout
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 8 }}
                  className={`relative flex items-start gap-3 overflow-hidden rounded-2xl border py-3 pl-4 pr-3.5 ${row}`}
                >
                  <span aria-hidden className={`absolute inset-y-0 left-0 w-1 ${bar}`} />
                  <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${glyph}`} aria-hidden />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-100">{a.title}</p>
                    {a.detail && <p className="truncate text-xs text-slate-400" title={a.detail}>{a.detail}</p>}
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
