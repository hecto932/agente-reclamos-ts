// Chips de configuración y panel "Usar tu propia API key" (BYOK).
// La API key del visitante vive solo en sessionStorage (esta pestaña) y solo sale del navegador hacia
// api.anthropic.com, al enviar un mensaje. Este sitio no tiene servidor propio que pueda recibirla:
// la CSP (connect-src https://api.anthropic.com) bloquea cualquier otro destino.
import { escapeHtml, formatNumber, query } from './dom.js';
import { appState } from './state.js';

const API_KEY_STORAGE_KEY = 'ta.anthropic_api_key';
/** Mismo formato que valida el motor (API_KEY_PATTERN en src/server/security.ts). */
const API_KEY_PATTERN = /^sk-ant-[A-Za-z0-9_-]{13,293}$/;

export const getUserApiKey = () => sessionStorage.getItem(API_KEY_STORAGE_KEY);

const lastFourCharacters = (apiKey) => apiKey.slice(-4);

export function renderConfigChips() {
  const { config } = appState;
  if (!config) return;
  const userApiKey = getUserApiKey();
  const keyChip = userApiKey
    ? `<span class="chip good" title="Tu navegador la manda solo a api.anthropic.com">tu API key (…${escapeHtml(lastFourCharacters(userApiKey))}) → api.anthropic.com</span>`
    : '<span class="chip bad" title="Ponla en el panel Usar tu propia API key">falta tu API key</span>';

  query('#config-chips').innerHTML = [
    `<span class="chip">modelo <b>${escapeHtml(config.model)}</b></span>`,
    `<span class="chip">tope <b>${config.max_iterations}</b> vueltas</span>`,
    `<span class="chip">repetición <b>×${config.repeat_threshold}</b> corta</span>`,
    `<span class="chip">hoy <b>${escapeHtml(config.today)}</b></span>`,
    keyChip,
  ].join('');
}

export function renderApiKeyPanel() {
  const { config } = appState;
  const userApiKey = getUserApiKey();

  query('#active-key-status').textContent = userApiKey
    ? `Key activa: sk-ant-…${lastFourCharacters(userApiKey)}`
    : 'Sin key: la necesitas para conversar con el agente.';
  if (!userApiKey) query('#key-panel').open = true;
  query('#forget-key-button').disabled = !userApiKey;
  query('#use-key-button').disabled = !query('#key-risks-checkbox').checked || !query('#api-key-input').value.trim();
  if (config) {
    query('#key-model').textContent = config.model;
    query('#key-budget').textContent = formatNumber(config.token_budget);
    renderDeployedSource(config, '#deployed-source');
    renderDeployedSource(config, '#intro-source');
  }
}

/** De qué commit del repo público sale el código que corre en esta página (para poder revisarlo). */
function renderDeployedSource(config, selector) {
  const repository = escapeHtml(config.repository_url);
  query(selector).innerHTML = config.commit
    ? `Código de esta página: commit <a href="${repository}/tree/${escapeHtml(config.commit)}" target="_blank" rel="noopener noreferrer"><code>${escapeHtml(config.commit.slice(0, 7))}</code></a> de <a href="${repository}" target="_blank" rel="noopener noreferrer">${repository.replace('https://', '')}</a>.`
    : `Código de esta página: <a href="${repository}" target="_blank" rel="noopener noreferrer">${repository.replace('https://', '')}</a> (versión local).`;
}

function refreshKeyViews() {
  query('#api-key-input').value = '';
  renderApiKeyPanel();
  renderConfigChips();
}

export function bindApiKeyPanel() {
  query('#api-key-input').oninput = renderApiKeyPanel;
  query('#key-risks-checkbox').onchange = renderApiKeyPanel;

  query('#key-form').onsubmit = (event) => {
    event.preventDefault();
    const apiKey = query('#api-key-input').value.trim();
    if (!query('#key-risks-checkbox').checked) return;
    if (!API_KEY_PATTERN.test(apiKey)) {
      alert('La API key debe empezar con sk-ant- y tener un formato válido.');
      return;
    }
    sessionStorage.setItem(API_KEY_STORAGE_KEY, apiKey);
    refreshKeyViews();
  };

  query('#forget-key-button').onclick = () => {
    sessionStorage.removeItem(API_KEY_STORAGE_KEY);
    refreshKeyViews();
  };
}
