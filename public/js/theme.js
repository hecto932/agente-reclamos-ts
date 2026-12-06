// Tema claro / oscuro / según el sistema. Los colores usan light-dark() en styles.css:
// sin data-theme manda el sistema; con data-theme="light" | "dark" manda la persona.
// La preferencia es lo único que esta app guarda en localStorage (nunca la key).
import { query } from './dom.js';

const THEME_STORAGE_KEY = 'ta.theme';
const THEMES = ['system', 'light', 'dark'];
const THEME_LABELS = { system: 'según el sistema', light: 'claro', dark: 'oscuro' };

const storedTheme = () => {
  const theme = localStorage.getItem(THEME_STORAGE_KEY);
  return THEMES.includes(theme) ? theme : 'system';
};

function applyTheme(theme) {
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  const label = `Tema: ${THEME_LABELS[theme]} (cambiar)`;
  query('#theme-button').setAttribute('aria-label', label);
  query('#theme-button').title = label;
}

export function bindTheme() {
  applyTheme(storedTheme());
  query('#theme-button').onclick = () => {
    const next = THEMES[(THEMES.indexOf(storedTheme()) + 1) % THEMES.length];
    if (next === 'system') localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, next);
    applyTheme(next);
  };
}
