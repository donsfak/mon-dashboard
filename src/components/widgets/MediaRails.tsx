import { Play, Sparkles, Inbox } from 'lucide-react';
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { useDashboard } from '../../data/context';
import { blocking } from '../../lib/api';
import type { Polled } from '../../lib/api';
import { formatDuration } from '../../lib/format';
import type { SeerrRequest } from '../../types';
import { Badge, PosterCard } from '../ui/PosterCard';
import { StaleBadge } from '../ui/StaleBadge';
import { EmptyMessage, StateMessage } from '../ui/StateMessage';
import { IconChip, Tile } from '../ui/Tile';

function Rail({ icon, title, count, source, service, empty, children }: {
  icon: LucideIcon;
  title: string;
  count?: number;
  source: Polled<unknown>;
  service: string;
  empty: string;
  children: ReactNode;
}) {
  return (
    <Tile className="p-5 sm:p-6">
      <div className="mb-5 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <IconChip icon={icon} accent="violet" />
          <h3 className="font-display text-[15px] font-semibold tracking-tight text-white">{title}</h3>
        </div>
        <div className="flex items-center gap-2">
          <StaleBadge source={source} />
          {!blocking(source) && count != null && <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs tabular-nums text-slate-400">{count} élément{count > 1 ? 's' : ''}</span>}
        </div>
      </div>
      {blocking(source) ? <StateMessage state={source.state} service={service} />
        : count === 0 ? <EmptyMessage>{empty}</EmptyMessage>
        : <div className="rail">{children}</div>}
    </Tile>
  );
}

const typeBadge = (type: string | null) =>
  type === 'tv' ? <Badge className="bg-violet-600/80 text-violet-50">Série</Badge>
  : type === 'movie' ? <Badge className="bg-sky-600/80 text-sky-50">Film</Badge>
  : null;

// mediaStatus: 3=processing, 4=partial, 5=available
const availability = (mediaStatus: number | null) =>
  mediaStatus === 5 ? <Badge className="bg-emerald-500/90 text-snow">Dispo</Badge>
  : mediaStatus === 4 ? <Badge className="bg-amber-500/90 text-snow">Partiel</Badge>
  : null;

const requestStatus = (r: SeerrRequest) => {
  if (r.mediaStatus === 5) return { label: 'Disponible', cls: 'bg-emerald-500/15 text-emerald-200 ring-emerald-400/30' };
  if (r.mediaStatus === 4) return { label: 'Partiel',    cls: 'bg-amber-500/15 text-amber-200 ring-amber-400/30' };
  if (r.requestStatus === 3) return { label: 'Refusée',  cls: 'bg-rose-500/15 text-rose-200 ring-rose-400/30' };
  if (r.requestStatus === 2 || r.mediaStatus === 3) return { label: 'Approuvée', cls: 'bg-cyan-500/15 text-cyan-200 ring-cyan-400/30' };
  return { label: 'En attente', cls: 'bg-slate-500/15 text-slate-300 ring-slate-400/30' };
};

export function ContinueWatching() {
  const { jellyfin } = useDashboard();
  const items = jellyfin.data ?? [];

  return (
    <Rail icon={Play} title="Reprendre la lecture" count={items.length} source={jellyfin} service="Jellyfin" empty="Rien en cours de visionnage">
      {items.map((m) => {
        const progress = m.duration > 0 ? Math.min(100, Math.round((m.playbackPosition / m.duration) * 100)) : 0;
        const remaining = m.duration - m.playbackPosition;
        return (
          <PosterCard
            key={m.id}
            poster={m.poster}
            title={m.title}
            subtitle={[m.episodeCode, remaining > 0 ? `${formatDuration(remaining)} restantes` : null].filter(Boolean).join(' · ')}
            progress={progress}
          />
        );
      })}
    </Rail>
  );
}

export function RecentlyAdded() {
  const { seerrAdded } = useDashboard();
  const items = seerrAdded.data ?? [];

  return (
    <Rail icon={Sparkles} title="Récemment ajoutés" count={items.length} source={seerrAdded} service="Seerr" empty="Aucun ajout récent">
      {items.map((m) => (
        <PosterCard
          key={m.id}
          poster={m.poster}
          title={m.title ?? 'Sans titre'}
          subtitle={m.year ? String(m.year) : null}
          topLeft={typeBadge(m.type)}
          topRight={availability(m.mediaStatus)}
        />
      ))}
    </Rail>
  );
}

function RequestCard({ r }: { r: SeerrRequest }) {
  const status = requestStatus(r);
  return (
    <article className="relative flex h-44 w-[22rem] shrink-0 overflow-hidden rounded-2xl border border-line bg-slate-900/60">
      {r.poster && <img src={r.poster} alt="" aria-hidden loading="lazy" className="absolute inset-0 h-full w-full scale-110 object-cover opacity-25 blur-md" />}
      <div className="absolute inset-0 bg-linear-to-r/srgb from-slate-950 via-slate-950/85 to-slate-950/40" />
      <div className="relative flex w-full gap-3 p-3">
        <div className="flex min-w-0 flex-1 flex-col justify-between">
          <div>
            <div className="mb-1.5 flex items-center gap-2 text-xs text-slate-400">
              {r.year && <span className="tabular-nums">{r.year}</span>}
              {typeBadge(r.type)}
            </div>
            <h4 className="line-clamp-2 font-display text-base font-semibold leading-snug text-white">{r.title ?? 'Sans titre'}</h4>
          </div>
          <div className="space-y-2">
            {r.requestedBy && (
              <div className="flex items-center gap-1.5 text-xs text-slate-300">
                {r.avatar
                  ? <img src={r.avatar} alt="" className="h-5 w-5 rounded-full ring-1 ring-white/10" />
                  : <span className="grid h-5 w-5 place-items-center rounded-full bg-cyan-500/20 text-2xs text-cyan-200">{r.requestedBy[0]?.toUpperCase()}</span>}
                <span className="truncate">{r.requestedBy}</span>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`rounded-full px-2.5 py-0.5 text-2xs font-medium ring-1 ring-inset ${status.cls}`}>{status.label}</span>
              {r.seasons.length > 0 && (
                <span className="text-2xs text-slate-400">S{r.seasons.join(', S')}</span>
              )}
            </div>
          </div>
        </div>
        {r.poster && (
          <img src={r.poster} alt="" loading="lazy" className="h-full w-24 shrink-0 rounded-xl object-cover shadow-lg shadow-black/40 ring-1 ring-white/10" />
        )}
      </div>
    </article>
  );
}

export function RecentRequests() {
  const { seerrRequests } = useDashboard();
  const items = seerrRequests.data ?? [];

  return (
    <Rail icon={Inbox} title="Demandes récentes" count={items.length} source={seerrRequests} service="Seerr" empty="Aucune demande">
      {items.map((r) => <RequestCard key={r.id} r={r} />)}
    </Rail>
  );
}

