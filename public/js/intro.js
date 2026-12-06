// Bienvenida en 3 pasos: 1) cómo funciona el agente, 2) a dónde viaja tu API key, 3) por dónde empezar.
// Se abre solo una vez por pestaña (un flag en sessionStorage; la key NO se guarda ahí) y se reabre con "¿Cómo funciona?".
import { query } from './dom.js';

const INTRO_SEEN_STORAGE_KEY = 'ta.intro_seen';
const STEP_TITLES = ['Antes de empezar: cómo funciona esta app', 'Tu API key: a dónde viaja', '¿Por dónde quieres empezar?'];
const STEP_COUNT = STEP_TITLES.length;

function goToStep(step) {
  const dialog = query('#intro-dialog');
  dialog.dataset.step = String(step);
  query('#intro-progress').textContent = `Paso ${step} de ${STEP_COUNT}`;
  query('#intro-title').textContent = STEP_TITLES[step - 1];
  query('#intro-close-button').textContent = step === STEP_COUNT ? 'Cerrar' : 'Saltar';
  dialog.scrollTop = 0;
  query('#intro-title').focus();
}

const currentStep = () => Number(query('#intro-dialog').dataset.step);

const openIntro = () => {
  const dialog = query('#intro-dialog');
  goToStep(1);
  if (!dialog.open) dialog.showModal();
};

/** Abre la bienvenida si todavía no se vio en esta pestaña. */
export function showIntroOnce() {
  if (!sessionStorage.getItem(INTRO_SEEN_STORAGE_KEY)) openIntro();
}

/** `onReplay`: ver un ejemplo grabado. `onKey`: poner la API key. */
export function bindIntro({ onReplay, onKey }) {
  const dialog = query('#intro-dialog');
  // 'close' cubre los botones y también Esc.
  dialog.addEventListener('close', () => sessionStorage.setItem(INTRO_SEEN_STORAGE_KEY, '1'));

  query('#intro-button').onclick = openIntro;
  query('#intro-close-button').onclick = () => dialog.close();
  query('#intro-next-button').onclick = () => goToStep(Math.min(STEP_COUNT, currentStep() + 1));
  query('#intro-back-button').onclick = () => goToStep(Math.max(1, currentStep() - 1));
  query('#intro-replay-button').onclick = () => {
    dialog.close();
    onReplay();
  };
  query('#intro-accept-button').onclick = () => {
    dialog.close();
    onKey();
  };
}
