import { motion } from 'framer-motion';

// Circular progress ring with the value in the centre
export function Gauge({ percent, color, label, sub, size = 76 }: {
  percent: number;
  color: string;
  label: string;
  sub: string;
  size?: number;
}) {
  const stroke = 7;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const clamped = Math.min(100, Math.max(0, percent));

  return (
    <div className="flex flex-col items-center gap-2" role="meter" aria-valuenow={clamped} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90" aria-hidden>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" className="stroke-white/[0.06]" strokeWidth={stroke} />
          <motion.circle
            cx={size / 2} cy={size / 2} r={r} fill="none"
            stroke={color} strokeWidth={stroke} strokeLinecap="round"
            strokeDasharray={circ}
            initial={{ strokeDashoffset: circ }}
            animate={{ strokeDashoffset: circ - (clamped / 100) * circ }}
            transition={{ duration: 0.9, ease: 'easeOut' }}
            style={{ filter: `drop-shadow(0 0 6px ${color}66)` }}
          />
        </svg>
        <span className="absolute inset-0 flex items-center justify-center gap-px font-display text-lg font-semibold tabular-nums text-white">
          {Math.round(clamped)}<span className="text-xs font-medium text-slate-500">%</span>
        </span>
      </div>
      <div className="text-center">
        <p className="text-sm font-medium text-slate-200">{label}</p>
        <p className="text-xs tabular-nums text-slate-500">{sub}</p>
      </div>
    </div>
  );
}
