import { Mail } from 'lucide-react';
import { useDashboard } from '../../data/context';
import { EmptyMessage, StateMessage } from '../ui/StateMessage';
import { Tile, TileHeader } from '../ui/Tile';

export function InboxTile({ className = '' }: { className?: string }) {
  const { gmail } = useDashboard();
  const inboxes = gmail.data ?? [];
  const connected = inboxes.filter((i) => i.configured);
  const unread = connected.reduce((sum, i) => sum + i.count, 0);

  return (
    <Tile className={className}>
      <TileHeader icon={Mail} accent="rose" title="Boîtes mail" />
      {gmail.state !== 'ok' ? (
        <StateMessage state={gmail.state} service="Gmail" compact />
      ) : inboxes.length === 0 ? (
        <EmptyMessage>Aucun compte Gmail</EmptyMessage>
      ) : (
        <>
          {connected.length > 0 && (
            <p className="mb-3 font-display text-4xl font-semibold tabular-nums text-white">
              {unread}<span className="ml-2 text-sm font-normal text-slate-500">non lu{unread > 1 ? 's' : ''}</span>
            </p>
          )}
          <ul className="space-y-1.5">
            {inboxes.map((inbox) => (
              <li key={inbox.email} className="flex items-center justify-between gap-3 rounded-xl px-3 py-2 transition-colors hover:bg-white/[0.04]">
                <div className="min-w-0">
                  <p className="truncate text-sm text-slate-200">{inbox.label}</p>
                  <p className="truncate text-[11px] text-slate-500">{inbox.email}</p>
                </div>
                {inbox.configured ? (
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${
                    inbox.count > 0 ? 'bg-rose-500/15 text-rose-200 ring-1 ring-inset ring-rose-400/30' : 'bg-emerald-500/10 text-emerald-300'
                  }`}>
                    {inbox.count}
                  </span>
                ) : (
                  <span className="shrink-0 text-[11px] text-amber-300/80" title="Jeton OAuth expiré — relancer scripts/gmail-auth.cjs">déconnecté</span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </Tile>
  );
}
