const STORAGE_KEY = 'radar_theme';

function preferredTheme() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {}
  try {
    if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark';
  } catch {}
  return 'light';
}

function applyTheme(theme) {
  const isDark = theme === 'dark';
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', isDark ? '#0b1120' : '#0f4c5c');
  const btn = document.getElementById('theme-toggle');
  if (btn) {
    btn.setAttribute('aria-checked', String(isDark));
    btn.setAttribute('aria-label', isDark ? 'Tema escuro ativo. Mudar para tema claro' : 'Tema claro ativo. Mudar para tema escuro');
    btn.title = isDark ? 'Mudar para tema claro' : 'Mudar para tema escuro';
    const label = btn.querySelector('.theme-switch-label');
    if (label) label.textContent = isDark ? 'Tema escuro' : 'Tema claro';
  }
}

let currentTheme = preferredTheme();
applyTheme(currentTheme);

function bindThemeToggle() {
  applyTheme(currentTheme);
  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(STORAGE_KEY, currentTheme); } catch {}
    applyTheme(currentTheme);
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bindThemeToggle, { once: true });
} else {
  bindThemeToggle();
}
