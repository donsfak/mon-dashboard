import type { Tone } from '../../lib/format';

// The glow takes the dot's own colour token, so it follows the theme with it
const tones: Record<Tone, string> = {
  ok:    'bg-emerald-400 shadow-[0_0_10px_rgb(var(--c-emerald-400)/0.7)]',
  warn:  'bg-amber-400 shadow-[0_0_10px_rgb(var(--c-amber-400)/0.7)]',
  error: 'bg-rose-500 shadow-[0_0_10px_rgb(var(--c-rose-500)/0.7)]',
  idle:  'bg-slate-600',
};

export function StatusDot({ tone, pulse = false, label }: { tone: Tone; pulse?: boolean; label?: string }) {
  return (
    <span className="relative inline-flex h-2 w-2 shrink-0" role={label ? 'img' : undefined} aria-label={label}>
      {pulse && tone !== 'idle' && (
        <span className={`absolute inset-0 animate-ping rounded-full opacity-60 motion-reduce:hidden ${tones[tone]}`} />
      )}
      <span className={`relative inline-flex h-2 w-2 rounded-full ${tones[tone]}`} />
    </span>
  );
}
