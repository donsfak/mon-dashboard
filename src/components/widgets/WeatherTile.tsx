import { Cloud, CloudLightning, CloudRain, CloudSnow, CloudSun, Droplets, Sun, Thermometer, Wind } from 'lucide-react';
import { useDashboard } from '../../data/context';
import { StateMessage } from '../ui/StateMessage';
import { Tile, TileHeader } from '../ui/Tile';

// OpenWeatherMap condition ids → icon — https://openweathermap.org/weather-conditions
const weatherIcon = (id: number) => {
  if (id >= 200 && id < 300) return { Icon: CloudLightning, color: 'text-amber-300' };
  if (id >= 300 && id < 400) return { Icon: Droplets,       color: 'text-cyan-300' };
  if (id >= 500 && id < 600) return { Icon: CloudRain,      color: 'text-cyan-300' };
  if (id >= 600 && id < 700) return { Icon: CloudSnow,      color: 'text-sky-200' };
  if (id === 800)             return { Icon: Sun,            color: 'text-amber-300' };
  if (id === 801)             return { Icon: CloudSun,       color: 'text-amber-200' };
  return                             { Icon: Cloud,          color: 'text-slate-300' };
};

export function WeatherTile({ className = '' }: { className?: string }) {
  const { weather } = useDashboard();
  const w = weather.data;
  const { Icon, color } = weatherIcon(w?.weatherId ?? 800);

  return (
    <Tile className={className}>
      <TileHeader icon={Sun} accent="amber" title={w ? w.city : 'Météo'} meta={w?.country} />
      {weather.state !== 'ok' || !w ? (
        <StateMessage state={weather.state} service="Météo" compact />
      ) : (
        <>
          <div className="flex items-center justify-between">
            <p className="font-display text-5xl font-semibold tracking-tight text-white tabular-nums">
              {w.temperature}<span className="text-2xl text-slate-500">°C</span>
            </p>
            <Icon className={`h-12 w-12 ${color} drop-shadow-[0_0_14px_currentColor]`} aria-hidden />
          </div>
          <p className="mt-1 text-sm capitalize text-slate-400">{w.description}</p>
          <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-white/[0.06] pt-4 text-xs">
            {[
              { icon: Thermometer, label: 'Ressenti', value: `${w.feelsLike}°` },
              { icon: Droplets,    label: 'Humidité', value: `${w.humidity}%` },
              { icon: Wind,        label: 'Vent',     value: `${w.windSpeed} m/s` },
            ].map(({ icon: I, label, value }) => (
              <div key={label}>
                <dt className="flex items-center gap-1 text-slate-500"><I className="h-3 w-3" aria-hidden />{label}</dt>
                <dd className="mt-0.5 font-medium text-slate-200 tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </Tile>
  );
}
