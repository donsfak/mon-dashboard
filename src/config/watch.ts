// Tech watch ("Veille") — display settings. Sources and themes live in server/watch-config.js.

// Obsidian vault that receives "Envoyer vers Obsidian" notes
export const OBSIDIAN_VAULT = 'My-Brain';
// One sub-folder per section: 60-Veille/<theme label>/, general news in "À la une"
export const OBSIDIAN_FOLDER = '60-Veille';
export const OBSIDIAN_GENERAL_FOLDER = 'À la une';
// Index note every Veille note links to (60-Veille/Veille MOC.md in the vault)
export const OBSIDIAN_MOC = 'Veille MOC';

// Colour of each theme (literal classes so Tailwind keeps them)
export const THEME_DOT: Record<string, string> = {
  'data-ia':       'bg-violet-400',
  'devops':        'bg-cyan-400',
  'cloud':         'bg-sky-400',
  'web':           'bg-amber-400',
  'mobile':        'bg-emerald-400',
  'securite':      'bg-rose-400',
  'blockchain':    'bg-orange-400',
  'cryptographie': 'bg-violet-300',
};

// A release published less than this long ago is flagged "Nouveau"
export const NEW_RELEASE_DAYS = 7;
