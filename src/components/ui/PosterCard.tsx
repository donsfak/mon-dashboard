import { useState } from 'react';
import type { ReactNode } from 'react';
import { Film } from 'lucide-react';

// Portrait media card shared by the Jellyfin and Seerr rails
export function PosterCard({ poster, title, subtitle, topLeft, topRight, progress }: {
  poster: string | null;
  title: string;
  subtitle?: string | null;
  topLeft?: ReactNode;
  topRight?: ReactNode;
  progress?: number; // 0–100
}) {
  const [broken, setBroken] = useState(false);
  const showImage = poster && !broken;

  return (
    <article className="group w-36 shrink-0 sm:w-40">
      <div className="relative aspect-[2/3] overflow-hidden rounded-2xl border border-white/[0.07] bg-slate-800/60 shadow-lg shadow-black/40">
        {showImage ? (
          <img
            src={poster}
            alt=""
            loading="lazy"
            onError={() => setBroken(true)}
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04] motion-reduce:transition-none"
          />
        ) : (
          <div className="absolute inset-0 grid place-items-center bg-gradient-to-br from-slate-800 to-slate-900">
            <Film className="h-8 w-8 text-slate-600" aria-hidden />
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-transparent" />
        {topLeft && <div className="absolute left-2 top-2">{topLeft}</div>}
        {topRight && <div className="absolute right-2 top-2">{topRight}</div>}
        {progress != null && progress > 0 && (
          <div className="absolute inset-x-2 bottom-2 h-1 overflow-hidden rounded-full bg-white/15">
            <div className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400" style={{ width: `${progress}%` }} />
          </div>
        )}
      </div>
      <div className="mt-2 px-0.5">
        <h4 className="truncate text-sm font-medium text-slate-100" title={title}>{title}</h4>
        {subtitle && <p className="truncate text-xs text-slate-500">{subtitle}</p>}
      </div>
    </article>
  );
}

export function Badge({ children, className }: { children: ReactNode; className: string }) {
  return (
    <span className={`rounded-md px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider backdrop-blur ${className}`}>
      {children}
    </span>
  );
}
