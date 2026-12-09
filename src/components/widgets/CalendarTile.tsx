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
      <div className="grid grid-cols-7 gap-1 text-center text-xs">
        {WEEK_DAYS.map((d, i) => (
          <div key={i} className={`py-1 text-[10px] font-semibold ${i >= 5 ? 'text-slate-600' : 'text-slate-500'}`}>{d}</div>
        ))}
        {Array.from({ length: leadingBlanks }, (_, i) => <div key={`blank-${i}`} />)}
        {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
          const isToday = day === today.getDate();
          return (
            <div
              key={day}
              aria-current={isToday ? 'date' : undefined}
              className={`grid aspect-square place-items-center rounded-lg tabular-nums ${
                isToday
                  ? 'bg-gradient-to-br from-cyan-400 to-violet-500 font-semibold text-white shadow-lg shadow-cyan-500/25'
                  : 'text-slate-400 hover:bg-white/[0.05]'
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
