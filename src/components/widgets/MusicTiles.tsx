import { useState } from 'react';
import { Disc3, ExternalLink, ListMusic, Pause, Play, SkipBack, SkipForward, Speaker } from 'lucide-react';
import { useDashboard } from '../../data/context';
import { API_BASE, blocking, isStale } from '../../lib/api';
import { timeAgo } from '../../lib/format';
import { useNow } from '../../lib/hooks';
import type { SpotifyTrack } from '../../types';
import { IconButton } from '../ui/IconButton';
import { StaleBadge } from '../ui/StaleBadge';
import { EmptyMessage, StateMessage } from '../ui/StateMessage';
import { LogoChip } from '../ui/AppLogo';
import { Tile, TileHeader } from '../ui/Tile';

const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const CONTROL_ERRORS: Record<string, string> = {
  premium: 'Les contrôles demandent Spotify Premium.',
  'no-device': 'Aucun appareil Spotify actif — lance d’abord la lecture quelque part.',
};

function Cover({ track, size }: { track: SpotifyTrack | null; size: 'lg' | 'sm' }) {
  const box = size === 'lg' ? 'h-36 w-36 sm:h-44 sm:w-44 rounded-2xl' : 'h-11 w-11 rounded-lg';
  return track?.image ? (
    <img src={track.image} alt="" loading="lazy" className={`${box} shrink-0 object-cover shadow-lg shadow-black/40 ring-1 ring-white/10`} />
  ) : (
    <div className={`${box} grid shrink-0 place-items-center bg-linear-to-br/srgb from-emerald-500/20 to-violet-500/20 ring-1 ring-white/10`}>
      <Disc3 className={size === 'lg' ? 'h-10 w-10 text-emerald-300/70' : 'h-5 w-5 text-emerald-300/70'} aria-hidden />
    </div>
  );
}

export function NowPlayingTile({ className = '' }: { className?: string }) {
  const { spotify } = useDashboard();
  const s = spotify.data;
  const now = useNow(1000);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Nothing active on any device: show the last track played instead
  const live = Boolean(s?.track);
  const track = s?.track ?? s?.recent[0] ?? null;
  // Advance the bar between two polls while music is playing — not when Spotify stopped answering:
  // the track may have ended long ago
  const elapsed = s?.isPlaying && !isStale(spotify) && spotify.updatedAt ? now.getTime() - spotify.updatedAt.getTime() : 0;
  const progress = Math.min(track?.durationMs ?? 0, (s?.progressMs ?? 0) + elapsed);
  const percent = track?.durationMs ? (progress / track.durationMs) * 100 : 0;

  const control = async (action: 'play' | 'pause' | 'next' | 'previous') => {
    setPending(action);
    setNotice(null);
    try {
      const res = await fetch(`${API_BASE}/spotify/player/${action}`, { method: 'POST' });
      if (res.ok) {
        // Spotify needs a moment before the new state is visible
        setTimeout(() => void spotify.refresh(), 500);
      } else {
        const body = await res.json().catch(() => ({}));
        setNotice(CONTROL_ERRORS[body.error] ?? 'Commande refusée par Spotify.');
      }
    } catch {
      setNotice('Serveur injoignable.');
    } finally {
      setPending(null);
    }
  };

  const button = 'grid place-items-center rounded-full transition-colors disabled:opacity-40';
  // Full-size cover for the background: the 300 px one looks soft once stretched over the tile
  const cover = !blocking(spotify) ? track?.imageLarge ?? track?.image ?? null : null;

  return (
    // Over the cover the dark palette is kept whatever the theme, so text stays readable
    <Tile className={`flex flex-col ${cover ? 'theme-dark text-on-image' : ''} ${className}`}>
      {cover && (
        <>
          {/* The album cover fills the tile… */}
          <img src={cover} alt="" aria-hidden className="pointer-events-none absolute inset-0 h-full w-full object-cover" />
          {/* Darker on the left where the text sits, the cover shows through on the right */}
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-linear-to-r/srgb from-black/85 via-black/60 to-black/15" />
          <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-linear-to-t/srgb from-black/50 to-transparent" />
          {/* …and paints its border */}
          <div aria-hidden className="image-border" style={{ backgroundImage: `url("${cover}")` }} />
        </>
      )}
      <div className="relative mb-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <LogoChip src="/icons/spotify.svg" size="md" />
          <h3 className="text-base font-semibold text-white">Spotify</h3>
        </div>
        <div className="flex items-center gap-2">
          <StaleBadge source={spotify} />
          {s?.device && (
            <span className="flex items-center gap-1.5 text-xs text-slate-300"><Speaker className="h-3.5 w-3.5" aria-hidden />{s.device.name}</span>
          )}
        </div>
      </div>

      {blocking(spotify) || !s ? (
        <div className="relative space-y-2">
          <StateMessage state={spotify.state} service="Spotify" />
          {spotify.state === 'unconfigured' && (
            <p className="text-xs text-slate-500">Relie ton compte avec <code className="font-mono">node scripts/spotify-auth.cjs</code>.</p>
          )}
        </div>
      ) : !track ? (
        <EmptyMessage>Aucune écoute récente</EmptyMessage>
      ) : (
        <div className="relative flex flex-1 flex-col gap-6 sm:flex-row sm:items-center">
          <Cover track={track} size="lg" />

          <div className="min-w-0 flex-1">
            <p className="eyebrow">{live ? (s.isPlaying ? 'En cours de lecture' : 'En pause') : 'Dernière écoute'}</p>
            <h3 className="mt-1 truncate font-display text-2xl font-semibold tracking-tight text-white" title={track.title}>{track.title}</h3>
            <p className="truncate text-slate-300">{track.artists}</p>
            {track.album && <p className="truncate text-sm text-slate-500">{track.album}</p>}

            {live && (
              <div className="mt-4">
                <div className="h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100} aria-label="Progression">
                  <div className="h-full rounded-full bg-linear-to-r/srgb from-emerald-400 to-cyan-400 transition-[width] duration-1000 ease-linear" style={{ width: `${percent}%` }} />
                </div>
                <div className="mt-1 flex justify-between text-xs tabular-nums text-slate-500">
                  <span>{mmss(progress)}</span>
                  <span>{mmss(track.durationMs)}</span>
                </div>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <IconButton onClick={() => void control('previous')} disabled={pending !== null} icon={SkipBack} size="md" shape="round" className="text-slate-300" label="Titre précédent" />
              <button
                type="button"
                onClick={() => void control(s.isPlaying ? 'pause' : 'play')}
                disabled={pending !== null}
                className={`${button} h-12 w-12 bg-emerald-400 text-slate-950 shadow-lg shadow-emerald-500/30 hover:bg-emerald-300`}
                aria-label={s.isPlaying ? 'Pause' : 'Lecture'}
              >
                {s.isPlaying ? <Pause className="h-5 w-5" aria-hidden /> : <Play className="h-5 w-5 translate-x-px" aria-hidden />}
              </button>
              <IconButton onClick={() => void control('next')} disabled={pending !== null} icon={SkipForward} size="md" shape="round" className="text-slate-300" label="Titre suivant" />

              <div className="ml-auto flex items-center gap-3 text-sm">
                {track.url && (
                  <a href={track.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-slate-400 transition-colors hover:text-emerald-300">
                    Spotify <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                  </a>
                )}
                <a href="mediahub://spotify" className="text-slate-400 transition-colors hover:text-emerald-300" title="Ouvre l’application Spotify sur le PC">
                  Ouvrir l’app
                </a>
              </div>
            </div>
            {notice && <p role="status" className="mt-2 text-xs text-amber-300">{notice}</p>}
          </div>
        </div>
      )}
    </Tile>
  );
}

export function RecentTracksTile({ className = '' }: { className?: string }) {
  const { spotify } = useDashboard();
  const recent = spotify.data?.recent ?? [];

  return (
    <Tile className={`flex flex-col ${className}`}>
      <TileHeader icon={ListMusic} accent="violet" title="Écoutes récentes" source={spotify} />
      {blocking(spotify) ? (
        <StateMessage state={spotify.state} service="Spotify" compact />
      ) : recent.length === 0 ? (
        <EmptyMessage>Aucune écoute récente</EmptyMessage>
      ) : (
        <ul className="-mx-2 space-y-1">
          {recent.map((t) => (
            <li key={t.id}>
              <a
                href={t.url ?? undefined}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-3 rounded-xl px-2 py-1.5 transition-colors hover:bg-surface-2"
              >
                <Cover track={t} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-slate-200">{t.title}</p>
                  <p className="truncate text-xs text-slate-500">{t.artists}</p>
                </div>
                {t.playedAt && <span className="shrink-0 text-xs text-slate-500">{timeAgo(new Date(t.playedAt))}</span>}
              </a>
            </li>
          ))}
        </ul>
      )}
    </Tile>
  );
}
