import { useCallback, useState } from 'react';

export type Theme = 'light' | 'dark';

// Browser bar colour: the page background, read from its token (--c-bg in tailwind.config.js)
// once the new theme applies, so the two can't drift apart
const themeColor = () => `rgb(${getComputedStyle(document.documentElement).getPropertyValue('--c-bg').trim()})`;

// Initial value is applied before paint by public/theme-init.js; this hook only reads and switches it
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
  );

  const toggle = useCallback(() => {
    setTheme((current) => {
      const next: Theme = current === 'light' ? 'dark' : 'light';
      document.documentElement.dataset.theme = next;
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColor());
      try { localStorage.setItem('theme', next); } catch { /* storage blocked: theme lasts for this visit */ }
      return next;
    });
  }, []);

  return { theme, toggle };
}
