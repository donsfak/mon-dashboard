// Applies the saved (or system) theme before first paint to avoid a flash of the wrong theme.
// Kept as a file rather than inline: the CSP only allows same-origin scripts.
(function () {
  var theme;
  try { theme = localStorage.getItem('theme'); } catch (e) { /* storage blocked */ }
  if (theme !== 'light' && theme !== 'dark') {
    theme = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  document.documentElement.dataset.theme = theme;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = theme === 'light' ? '#f1f4fa' : '#05070d';
})();
