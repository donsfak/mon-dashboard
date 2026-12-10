import { CalendarDays } from 'lucide-react';
import { useNow } from '../../lib/hooks';
import { Tile, TileHeader } from '../ui/Tile';

const WEEK_DAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

export function CalendarTile({ className = '' }: { className?: string }) {
  const today = useNow(60_000);
  const year = today.getFullYear();
  const month = today.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const leadingBlanks = (new Date(year, month, 1).getDay() + 6) % 7; // French weeks start on Monday

  return (
    <Tile className={className}>
      <TileHeader
        icon={CalendarDays}
        accent="emerald"
        title={today.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }).replace(/^./, (c) => c.toUpperCase())}
      />
      <div className="grid grid-cols-7 gap-1 text-center text-sm">
        {WEEK_DAYS.map((d, i) => (
          <div key={i} className={`pb-1.5 text-[11px] font-semibold ${i >= 5 ? 'text-violet-300/70' : 'text-slate-500'}`}>{d}</div>
        ))}
        {Array.from({ length: leadingBlanks }, (_, i) => <div key={`blank-${i}`} />)}
        {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
          const isToday = day === today.getDate();
          return (
            <div
              key={day}
              aria-current={isToday ? 'date' : undefined}
              className={`grid h-9 place-items-center rounded-xl tabular-nums transition-colors ${
                isToday
                  ? 'bg-gradient-to-br from-cyan-400 via-violet-500 to-fuchsia-500 font-semibold text-snow shadow-lg shadow-violet-500/30'
                  : 'text-slate-300 hover:bg-white/[0.06]'
              }`}
            >
              {day}
            </div>
          );
        })}
      </div>
    </Tile>
  );
}
