import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../../lib/theme';

// Light/dark switch: the knob slides onto the sun (light) or the moon (dark)
export function ThemeSwitch({ className = '' }: { className?: string }) {
  const { theme, toggle } = useTheme();
  const dark = theme === 'dark';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Thème sombre"
      title={dark ? 'Passer au thème clair' : 'Passer au thème sombre'}
      onClick={toggle}
      className={`relative flex h-7 w-[52px] shrink-0 items-center justify-between rounded-full border border-white/[0.08] bg-white/[0.05] px-1.5 text-slate-500 transition-colors hover:border-white/[0.18] ${className}`}
    >
      <span
        aria-hidden
        className={`absolute left-0.5 top-0.5 h-[22px] w-[22px] rounded-full bg-gradient-to-br shadow-md transition-transform duration-300 ease-out motion-reduce:transition-none ${
          dark ? 'translate-x-6 from-violet-500 to-cyan-500 shadow-violet-500/30' : 'translate-x-0 from-amber-300 to-orange-400 shadow-amber-500/30'
        }`}
      />
      <Sun className={`relative h-3.5 w-3.5 ${dark ? '' : 'text-snow'}`} aria-hidden />
      <Moon className={`relative h-3.5 w-3.5 ${dark ? 'text-snow' : ''}`} aria-hidden />
    </button>
  );
}
