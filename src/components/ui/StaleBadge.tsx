import { Clock3 } from 'lucide-react';
import { isStale } from '../../lib/api';
import type { FetchState } from '../../lib/api';
import { timeAgo } from '../../lib/format';
import { useNow } from '../../lib/hooks';

const hhmm = (d: Date) => d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

// Shown next to a widget's title while its source no longer answers and the data on screen
// is the last good one: its age, the time of that last success on hover
export function StaleBadge({ source }: { source: { state: FetchState; data: unknown; updatedAt: Date | null } }) {
  useNow(30_000);   // the age keeps counting while nothing new arrives
  if (!isStale(source) || !source.updatedAt) return null;
  return (
    <span
      role="status"
      title={`Le service ne répond plus : données de ${hhmm(source.updatedAt)}, la dernière mise à jour réussie`}
      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-2xs font-medium text-amber-300 ring-1 ring-inset ring-amber-400/25"
    >
      <Clock3 className="h-3 w-3" aria-hidden />
      Données {timeAgo(source.updatedAt)}
    </span>
  );
}
