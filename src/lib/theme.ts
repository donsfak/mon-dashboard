import { useCallback, useState } from 'react';

export type Theme = 'light' | 'dark';

const THEME_COLOR: Record<Theme, string> = { light: '#f1f4fa', dark: '#05070d' };

// Initial value is applied before paint by public/theme-init.js; this hook only reads and switches it
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
  );

  const toggle = useCallback(() => {
    setTheme((current) => {
      const next: Theme = current === 'light' ? 'dark' : 'light';
      document.documentElement.dataset.theme = next;
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[next]);
      try { localStorage.setItem('theme', next); } catch { /* storage blocked: theme lasts for this visit */ }
      return next;
    });
  }, []);

  return { theme, toggle };
}
