import defaultColors from 'tailwindcss/colors';
import plugin from 'tailwindcss/plugin';

// Theming: `white`, `slate` and the accent families resolve to CSS variables, so the
// light theme (html[data-theme="light"]) remaps them without touching component classes.
// `white` is the foreground ink; use `snow` where pure white is meant (text on gradients).
const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const ACCENTS = ['cyan', 'violet', 'rose', 'amber', 'emerald', 'orange', 'sky'];

// Light theme: slate mirrors around 500, pale accent shades darken to stay readable on white
const LIGHT_ACCENT = { 100: 800, 200: 800, 300: 700, 400: 600 };
const lightShade = (family, shade) =>
  family === 'slate' ? SHADES[SHADES.length - 1 - SHADES.indexOf(shade)] : LIGHT_ACCENT[shade] ?? shade;

const rgb = (hex) => hex.match(/[0-9a-f]{2}/gi).map((h) => parseInt(h, 16)).join(' ');
const varColor = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;

const families = ['slate', ...ACCENTS];
const palette = Object.fromEntries(
  families.map((f) => [f, Object.fromEntries(SHADES.map((s) => [s, varColor(`${f}-${s}`)]))])
);
const vars = (pick) => Object.fromEntries(
  families.flatMap((f) => SHADES.map((s) => [`--c-${f}-${s}`, rgb(defaultColors[f][pick(f, s)])]))
);

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        background: varColor('bg'),
        white: varColor('ink'),
        snow: '#ffffff',
        ...palette,
        // Surfaces and hairlines inside tiles: the ink at fixed opacities, so they follow the
        // theme (and .theme-dark). surface-1 for inset fills (wells, chips, segmented controls),
        // surface-2 for raised ones; line for borders, dividers and rings, line-strong to stand out.
        'surface-1': 'rgb(var(--c-ink) / 0.03)',
        'surface-2': 'rgb(var(--c-ink) / 0.06)',
        line: 'rgb(var(--c-ink) / 0.06)',
        'line-strong': 'rgb(var(--c-ink) / 0.1)',
      },
      fontSize: {
        // Captions, badges, fine print under a figure
        '2xs': '0.6875rem',
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['Sora', 'Inter', 'ui-sans-serif', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
    },
  },
  plugins: [
    plugin(({ addBase }) => addBase({
      ':root': { '--c-bg': '5 7 13', '--c-ink': '255 255 255', ...vars((_, s) => s) },
      ':root[data-theme="light"]': { '--c-bg': '241 244 250', '--c-ink': '15 23 42', ...vars(lightShade) },
      // Dark palette on one element whatever the theme — for content laid over images
      '.theme-dark': { '--c-ink': '255 255 255', ...vars((_, s) => s) },
    })),
  ],
}
