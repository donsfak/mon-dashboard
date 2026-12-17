import { Cloud, CloudLightning, CloudRain, CloudSnow, CloudSun, Droplets, Sun, Thermometer, Wind } from 'lucide-react';
import { useDashboard } from '../../data/context';
import { blocking } from '../../lib/api';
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
    <Tile className={`flex flex-col ${className}`}>
      <div aria-hidden className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-amber-400/15 blur-3xl" />
      <TileHeader icon={Sun} accent="amber" title={w ? w.city : 'Météo'} meta={w?.country} source={weather} />
      {blocking(weather) || !w ? (
        <StateMessage state={weather.state} service="Météo" compact />
      ) : (
        <>
          <div className="relative flex items-center justify-between gap-4">
            <div>
              <p className="font-display text-6xl font-semibold leading-none tracking-tight text-white tabular-nums">
                {w.temperature}<span className="align-top text-2xl font-medium text-slate-500">°C</span>
              </p>
              <p className="mt-2 text-sm capitalize text-slate-400">{w.description}</p>
            </div>
            <span className="grid h-20 w-20 shrink-0 place-items-center rounded-full bg-surface-1 ring-1 ring-inset ring-line">
              <Icon className={`h-11 w-11 ${color} drop-shadow-[0_0_16px_currentColor]`} aria-hidden />
            </span>
          </div>
          <dl className="relative mt-auto grid grid-cols-3 gap-2 pt-6 text-xs">
            {[
              { icon: Thermometer, label: 'Ressenti', value: `${w.feelsLike}°` },
              { icon: Droplets,    label: 'Humidité', value: `${w.humidity} %` },
              { icon: Wind,        label: 'Vent',     value: `${w.windSpeed} m/s` },
            ].map(({ icon: I, label, value }) => (
              <div key={label} className="well px-3 py-2.5">
                <dt className="flex items-center gap-1.5 text-slate-500"><I className="h-3.5 w-3.5" aria-hidden />{label}</dt>
                <dd className="mt-1 text-sm font-semibold text-slate-200 tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </Tile>
  );
}
