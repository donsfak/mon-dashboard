import { motion } from 'framer-motion';
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { fadeUp } from './motion';
import { StaleBadge } from './StaleBadge';
import { isStale } from '../../lib/api';
import type { FetchState } from '../../lib/api';

type StaleSource = { state: FetchState; data: unknown; updatedAt: Date | null };

const accents = {
  cyan:    'from-cyan-400/20 to-cyan-400/5 text-cyan-300 ring-cyan-400/25',
  violet:  'from-violet-400/20 to-violet-400/5 text-violet-300 ring-violet-400/25',
  emerald: 'from-emerald-400/20 to-emerald-400/5 text-emerald-300 ring-emerald-400/25',
  amber:   'from-amber-400/20 to-amber-400/5 text-amber-300 ring-amber-400/25',
  rose:    'from-rose-400/20 to-rose-400/5 text-rose-300 ring-rose-400/25',
  orange:  'from-orange-400/20 to-orange-400/5 text-orange-300 ring-orange-400/25',
} as const;

export type Accent = keyof typeof accents;

export function Tile({ className = '', children }: { className?: string; children: ReactNode }) {
  return (
    <motion.div variants={fadeUp} className={`tile ${className}`}>
      {children}
    </motion.div>
  );
}

export function IconChip({ icon: Icon, accent = 'cyan', size = 'md' }: { icon: LucideIcon; accent?: Accent; size?: 'md' | 'lg' }) {
  const box = size === 'lg' ? 'h-12 w-12 rounded-2xl' : 'h-9 w-9 rounded-xl';
  const glyph = size === 'lg' ? 'h-5 w-5' : 'h-[18px] w-[18px]';
  return (
    <span className={`grid shrink-0 place-items-center bg-linear-to-br/srgb ring-1 ring-inset ${box} ${accents[accent]}`}>
      <Icon className={glyph} aria-hidden />
    </span>
  );
}

export function TileHeader({ icon, title, accent = 'cyan', meta, source }: {
  icon: LucideIcon;
  title: string;
  accent?: Accent;
  meta?: ReactNode;
  source?: StaleSource;   // the tile's data source: its age is shown when it no longer answers
}) {
  const stale = source && isStale(source);
  return (
    <div className="mb-5 flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <IconChip icon={icon} accent={accent} />
        <h3 className="truncate font-display text-[15px] font-semibold tracking-tight text-white">{title}</h3>
      </div>
      {(meta || stale) && (
        <div className="flex shrink-0 items-center gap-2 text-xs text-slate-400">
          {source && <StaleBadge source={source} />}
          {meta}
        </div>
      )}
    </div>
  );
}
