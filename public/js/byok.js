// Estado de la API key del visitante (BYOK): chip de la barra superior, pestaña "API key" del panel
// y chips de configuración del motor.
// La API key vive SOLO EN MEMORIA: en la variable `userApiKey` de este módulo. Nunca se escribe en sessionStorage,
// localStorage, cookies ni en el DOM, así que no queda en disco ni vuelve al restaurar o duplicar la pestaña:
// al recargar la página hay que ponerla de nuevo. Solo sale del navegador hacia api.anthropic.com, al enviar un mensaje.
import { engine } from './agent.js';
import { escapeHtml, formatNumber, query, setHtml } from './dom.js';
import { appState } from './state.js';

/** La key del visitante, o null. No se exporta: el resto de la UI la pide con getUserApiKey() justo al enviar. */
let userApiKey = null;

export const getUserApiKey = () => userApiKey;

const lastFourCharacters = (apiKey) => apiKey.slice(-4);

/** Chip de la barra superior: falta la key o está activa. Abre la pestaña "API key". */
function renderKeyStatus() {
  const userApiKey = getUserApiKey();
  const chip = query('#key-status-button');
  chip.dataset.state = userApiKey ? 'active' : 'missing';
  query('#key-status-text').textContent = userApiKey ? `Key …${lastFourCharacters(userApiKey)}` : 'Sin API key';
  chip.title = userApiKey ? 'Tu navegador la manda solo a api.anthropic.com' : 'Ponla para conversar en vivo (las grabaciones no la necesitan)';
}

export function renderConfigChips() {
  const { config } = appState;
  renderKeyStatus();
  if (!config) return;
  const userApiKey = getUserApiKey();
  const keyChip = userApiKey
    ? `<span class="chip good">tu API key (…${escapeHtml(lastFourCharacters(userApiKey))}) → api.anthropic.com</span>`
    : '<span class="chip bad">falta tu API key</span>';

  const chips = [
    `<span class="chip">modelo <b>${escapeHtml(config.model)}</b></span>`,
    `<span class="chip">tope <b>${config.max_iterations}</b> vueltas</span>`,
    `<span class="chip">repetición <b>×${config.repeat_threshold}</b> corta</span>`,
    `<span class="chip">hoy <b>${escapeHtml(config.today)}</b></span>`,
    keyChip,
  ];
  setHtml(query('#config-chips'), chips.join(''));
}

export function renderApiKeyPanel() {
  const { config } = appState;
  const userApiKey = getUserApiKey();

  const status = query('#active-key-status');
  status.textContent = userApiKey ? `Key activa: sk-ant-…${lastFourCharacters(userApiKey)}` : 'Sin key: la necesitas para conversar en vivo con el agente.';
  status.classList.toggle('active', Boolean(userApiKey));
  query('#forget-key-button').disabled = !userApiKey;
  query('#use-key-button').disabled = !query('#key-risks-checkbox').checked || !query('#api-key-input').value.trim();
  if (config) {
    query('#key-model').textContent = config.model;
    query('#key-budget').textContent = formatNumber(config.token_budget);
    renderDeployedSource(config, '#deployed-source');
    renderDeployedSource(config, '#intro-source');
  }
}

/** De qué commit del repo público sale el código que corre en esta página (para poder revisarlo), y dónde están los límites. */
function renderDeployedSource(config, selector) {
  const repository = escapeHtml(config.repository_url);
  const limits = ` <a href="${repository}/blob/master/docs/seguridad.md" target="_blank" rel="noopener noreferrer">Qué se garantiza, qué no y cómo comprobarlo</a>.`;
  const source = config.commit
    ? `Código de esta página: commit <a href="${repository}/tree/${escapeHtml(config.commit)}" target="_blank" rel="noopener noreferrer"><code>${escapeHtml(config.commit.slice(0, 7))}</code></a> de <a href="${repository}" target="_blank" rel="noopener noreferrer">${repository.replace('https://', '')}</a>.`
    : `Código de esta página: <a href="${repository}" target="_blank" rel="noopener noreferrer">${repository.replace('https://', '')}</a> (versión local).`;
  setHtml(query(selector), source + limits);
}

function showKeyError(message) {
  const error = query('#key-error');
  error.textContent = message;
  error.hidden = !message;
}

function refreshKeyViews() {
  query('#api-key-input').value = '';
  showKeyError('');
  renderApiKeyPanel();
  renderConfigChips();
}

/** `onForget`: se llama al pulsar Olvidar, para cortar el mensaje que esté en curso con esa key. */
export function bindApiKeyPanel({ onForget } = {}) {
  query('#api-key-input').oninput = () => {
    showKeyError('');
    renderApiKeyPanel();
  };
  query('#key-risks-checkbox').onchange = renderApiKeyPanel;

  query('#key-form').onsubmit = (event) => {
    event.preventDefault();
    const apiKey = query('#api-key-input').value.trim();
    if (!query('#key-risks-checkbox').checked) return;
    // El formato lo define el motor (src/server/security.ts): aquí no se repite la expresión.
    if (!engine.isValidApiKey(apiKey)) {
      showKeyError('La API key debe empezar con sk-ant- y tener un formato válido.');
      return;
    }
    userApiKey = apiKey;
    refreshKeyViews();
  };

  query('#forget-key-button').onclick = () => {
    userApiKey = null;
    onForget?.();
    refreshKeyViews();
  };
}
