// Disclaimer de bienvenida: explica cómo funciona la app, que hace falta la API key del visitante y a dónde viaja.
// Se abre solo una vez por pestaña (flag en sessionStorage, como la key) y se reabre con "¿Cómo funciona?".
import { getUserApiKey } from './byok.js';
import { query } from './dom.js';

const INTRO_SEEN_STORAGE_KEY = 'ta.intro_seen';

const openIntro = () => {
  const dialog = query('#intro-dialog');
  if (!dialog.open) dialog.showModal();
};

/** Abre el disclaimer si todavía no se vio en esta pestaña. */
export function showIntroOnce() {
  if (!sessionStorage.getItem(INTRO_SEEN_STORAGE_KEY)) openIntro();
}

export function bindIntro() {
  const dialog = query('#intro-dialog');
  // 'close' cubre los botones y también Esc.
  dialog.addEventListener('close', () => sessionStorage.setItem(INTRO_SEEN_STORAGE_KEY, '1'));

  query('#intro-button').onclick = openIntro;
  query('#intro-close-button').onclick = () => dialog.close();
  query('#intro-accept-button').onclick = () => {
    dialog.close();
    if (getUserApiKey()) return;
    query('#key-panel').open = true;
    query('#api-key-input').focus();
  };
}
