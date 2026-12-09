export const timeAgo = (date: Date | null) => {
  if (!date) return null;
  const mins = Math.floor((Date.now() - date.getTime()) / 60000);
  if (mins < 1) return "à l'instant";
  if (mins < 60) return `il y a ${mins} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `il y a ${hrs} h`;
  return `il y a ${Math.floor(hrs / 24)} j`;
};

export const formatDuration = (totalSeconds: number) => {
  const s = Math.max(0, Math.floor(totalSeconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`;
};

export const greeting = (date: Date) => {
  const h = date.getHours();
  if (h < 5) return 'Bonne nuit';
  if (h < 12) return 'Bonjour';
  if (h < 18) return 'Bon après-midi';
  return 'Bonsoir';
};

export type Tone = 'ok' | 'warn' | 'error' | 'idle';

export const latencyTone = (ms: number | null): Tone => {
  if (ms == null) return 'idle';
  if (ms < 60) return 'ok';
  if (ms < 120) return 'warn';
  return 'error';
};

export const usageTone = (percent: number): Tone => {
  if (percent >= 90) return 'error';
  if (percent >= 75) return 'warn';
  return 'ok';
};

// Docker's English status ("Up 2 hours (healthy)", "Exited (1) 3 days ago") → French
const DOCKER_UNITS: [RegExp, string][] = [
  [/\bAbout an hour\b/i, 'environ 1 h'],
  [/\bAbout a minute\b/i, 'environ 1 min'],
  [/\bLess than a second\b/i, "moins d'une seconde"],
  [/\b(\d+) seconds?\b/i, '$1 s'],
  [/\b(\d+) minutes?\b/i, '$1 min'],
  [/\b(\d+) hours?\b/i, '$1 h'],
  [/\b(\d+) days?\b/i, '$1 j'],
  [/\b(\d+) weeks?\b/i, '$1 sem.'],
  [/\b(\d+) months?\b/i, '$1 mois'],
  [/\ban? (hour|minute|day|week|month)\b/i, '1 $1'],
];

export const dockerStatusFr = (status: string) => {
  let s = status
    .replace(/\s*\(healthy\)/i, ' · sain')
    .replace(/\s*\(unhealthy\)/i, ' · défaillant')
    .replace(/\s*\(health: starting\)/i, ' · démarrage');
  for (const [re, fr] of DOCKER_UNITS) s = s.replace(re, fr);
  return s
    .replace(/^Up (.+?)( · .+)?$/i, (_m, d: string, h = '') => `Actif depuis ${d}${h}`)
    .replace(/^Exited \((\d+)\) (.+) ago$/i, 'Arrêté ($1) il y a $2')
    .replace(/^Restarting \((\d+)\) (.+) ago$/i, 'Redémarre ($1) · il y a $2')
    .replace(/^Created$/i, 'Créé')
    .replace(/^Paused$/i, 'En pause');
};
