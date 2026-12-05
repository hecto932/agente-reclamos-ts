// Chips de configuración y panel "Usar tu propia API key" (BYOK).
// La API key del usuario vive solo en sessionStorage (esta pestaña) y solo viaja al enviar un mensaje.
import { readStoredToken } from './api-client.js';
import { escapeHtml, formatNumber, formatTime, query } from './dom.js';
import { appState } from './state.js';

const API_KEY_STORAGE_KEY = 'ta.anthropic_api_key';
/** Mismo formato que valida el servidor (src/server/security.ts). */
const API_KEY_PATTERN = /^sk-ant-[A-Za-z0-9_-]{13,293}$/;

export const getUserApiKey = () => sessionStorage.getItem(API_KEY_STORAGE_KEY);

const lastFourCharacters = (apiKey) => apiKey.slice(-4);

export function renderConfigChips() {
  const { config } = appState;
  if (!config) return;
  const userApiKey = getUserApiKey();
  const token = readStoredToken();

  const authChip = config.auth_required
    ? `<span class="chip good">acceso protegido${token ? ` · token vence ${escapeHtml(formatTime(token.expires_at))}` : ''}</span>`
    : '';
  const keyChip = userApiKey
    ? `<span class="chip good">usando tu API key (…${escapeHtml(lastFourCharacters(userApiKey))})</span>`
    : config.server_key_available
      ? '<span class="chip">usando la key del servidor</span>'
      : '<span class="chip bad" title="Configura tu propia API key en el panel de la izquierda">falta ANTHROPIC_API_KEY</span>';

  query('#config-chips').innerHTML = [
    `<span class="chip">modelo <b>${escapeHtml(config.model)}</b></span>`,
    `<span class="chip">tope <b>${config.max_iterations}</b> vueltas</span>`,
    `<span class="chip">repetición <b>×${config.repeat_threshold}</b> corta</span>`,
    `<span class="chip">hoy <b>${escapeHtml(config.today)}</b></span>`,
    authChip,
    keyChip,
  ].join('');
}

export function renderApiKeyPanel() {
  const { config } = appState;
  const userApiKey = getUserApiKey();
  const serverHasKey = config?.server_key_available;

  query('#active-key-status').textContent = userApiKey
    ? `Key activa: sk-ant-…${lastFourCharacters(userApiKey)}`
    : serverHasKey
      ? 'Sin key propia: se usa la del servidor.'
      : 'Este servidor no tiene key propia: necesitas la tuya para conversar.';

  if (config && !serverHasKey) {
    query('#key-intro').textContent = 'Este despliegue no tiene una API key propia: pon la tuya para usar el agente.';
    if (!userApiKey) query('#key-panel').open = true;
  }
  query('#forget-key-button').disabled = !userApiKey;
  query('#use-key-button').disabled = !query('#key-risks-checkbox').checked || !query('#api-key-input').value.trim();
  if (config) {
    query('#key-model').textContent = config.model;
    query('#key-budget').textContent = formatNumber(config.token_budget);
  }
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
