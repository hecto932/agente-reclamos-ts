// Cajón lateral (sesión, API key, registro, cola, memoria, datos simulados) y diálogos que se cierran al
// pulsar fuera. Las pestañas siguen el patrón ARIA tablist: ← → mueven entre ellas.
import { query } from './dom.js';

export function selectTab(name) {
  for (const button of document.querySelectorAll('#tabs [data-tab]')) {
    const selected = button.dataset.tab === name;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
  }
  for (const panel of document.querySelectorAll('#drawer .tab')) panel.classList.toggle('active', panel.id === `tab-${name}`);
}

/** Abre el cajón en una pestaña. */
export function openDrawer(tab = 'session') {
  selectTab(tab);
  const drawer = query('#drawer');
  if (!drawer.open) drawer.showModal();
  query(`#tabs [data-tab="${tab}"]`).focus();
}

export const closeDrawer = () => query('#drawer').close();

/** Un clic en el velo (fuera del contenido) cierra el diálogo. */
export function closeOnBackdropClick(dialog) {
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    if (!inside) dialog.close();
  });
}

export function bindDrawer() {
  const drawer = query('#drawer');
  closeOnBackdropClick(drawer);
  query('#drawer-close-button').onclick = closeDrawer;

  const tabs = query('#tabs');
  tabs.onclick = (event) => {
    const button = event.target.closest('[data-tab]');
    if (button) selectTab(button.dataset.tab);
  };
  tabs.onkeydown = (event) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    const buttons = [...tabs.querySelectorAll('[data-tab]')];
    const current = buttons.findIndex((button) => button.getAttribute('aria-selected') === 'true');
    const next = buttons[(current + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length];
    selectTab(next.dataset.tab);
    next.focus();
  };
}
