// Utilidades del DOM y de formato. No tocan `document` al cargar, así markdown.js se puede probar en Node.

/** Atajo de document.querySelector. */
export const query = (selector) => document.querySelector(selector);

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escapa texto para insertarlo en HTML. Todo dato que venga del servidor o del modelo pasa por aquí. */
export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);

/**
 * ÚNICA puerta por la que entra HTML a la página. La CSP exige Trusted Types (`require-trusted-types-for 'script'`,
 * `trusted-types ta-html`): fuera de esta política, cualquier innerHTML lanza un error en el navegador.
 * La política no limpia nada: quien arma el HTML ya escapó cada dato con escapeHtml (test/ui y la e2e lo comprueban).
 * En Node y en navegadores sin Trusted Types, `trustedTypes` no existe y el texto pasa tal cual.
 */
const htmlPolicy = globalThis.trustedTypes?.createPolicy('ta-html', { createHTML: (html) => html });
const trustedHtml = (html) => (htmlPolicy ? htmlPolicy.createHTML(html) : html);

/** Reemplaza el contenido de `element` por `html` (ya escapado). */
export function setHtml(element, html) {
  element.innerHTML = trustedHtml(html);
}

/** Agrega `html` (ya escapado) al final de `element`. */
export function appendHtml(element, html) {
  element.insertAdjacentHTML('beforeend', trustedHtml(html));
}

/** JSON con sangría, ya escapado para un <pre>. */
export const formatJson = (value) => escapeHtml(JSON.stringify(value, null, 2));

export const formatNumber = (value) => Number(value).toLocaleString('es-MX');

export const formatTime = (isoDate) => new Date(isoDate).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });

/** Etiquetas en español de los permisos de las herramientas. */
const PERMISSION_LABELS = { read: 'lectura', write: 'escritura', human_approval: 'aprobación humana' };

export const permissionBadge = (permission) =>
  `<span class="badge permission ${escapeHtml(permission)}">${escapeHtml(PERMISSION_LABELS[permission] ?? permission)}</span>`;

export const validationBadge = (validation) =>
  `<span class="badge ${validation === 'ok' ? 'ok' : 'error'}">${escapeHtml(validation)}</span>`;
