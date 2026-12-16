import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

// Button showing only an icon. Its label is required: it names the button for screen readers
// (aria-label) and shows on hover (title, unless one is given).
//   xs 24 px — actions in a tile header (refresh)
//   sm 32 px — actions on a list row
//   md 40 px — media controls
const sizes = {
  xs: { box: 'h-6 w-6', glyph: 'h-3.5 w-3.5' },
  sm: { box: 'h-8 w-8', glyph: 'h-4 w-4' },
  md: { box: 'h-10 w-10', glyph: 'h-5 w-5' },
} as const;

const tones = {
  default: 'text-slate-400 hover:bg-white/10 hover:text-white',
  // Outlined, turns red on hover: actions that end something (sign out)
  danger: 'border border-white/[0.08] bg-white/[0.04] text-slate-400 hover:border-rose-400/40 hover:text-rose-300',
} as const;

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'children'> & {
  label: string;
  /** The icon, sized for the button; or `children` for a custom glyph */
  icon?: LucideIcon;
  children?: ReactNode;
  size?: keyof typeof sizes;
  shape?: 'square' | 'round';
  tone?: keyof typeof tones;
  /** Work in progress: disabled, the icon spins, the cursor waits */
  busy?: boolean;
};

export function IconButton({
  label, icon: Icon, children, size = 'sm', shape = 'square', tone = 'default', busy = false,
  title, disabled, className = '', type = 'button', ...rest
}: Props) {
  const { box, glyph } = sizes[size];
  return (
    <button
      type={type}
      aria-label={label}
      title={title ?? label}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={`grid shrink-0 place-items-center transition-colors disabled:cursor-not-allowed disabled:opacity-40 aria-busy:cursor-wait aria-busy:opacity-100 ${
        shape === 'round' ? 'rounded-full' : 'rounded-lg'} ${box} ${tones[tone]} ${className}`}
      {...rest}
    >
      {Icon ? <Icon className={`${glyph} ${busy ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden /> : children}
    </button>
  );
}
