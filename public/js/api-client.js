// Acceso a la API: bearer token, peticiones autenticadas y lectura del stream NDJSON.
// El token se guarda en localStorage con su vencimiento. El código de acceso NUNCA se guarda.
import { appState } from './state.js';

const TOKEN_STORAGE_KEY = 'ta.auth_token';
/** Un token que vence en menos de esto se considera vencido. */
const TOKEN_EXPIRY_MARGIN_MS = 5000;
const MAX_ACCESS_CODE_ATTEMPTS = 3;

let pendingTokenRequest = null;
let onTokenStored = () => {};

/** Permite a la UI reaccionar cuando se guarda un token nuevo (sin dependencia circular). */
export function setTokenStoredListener(listener) {
  onTokenStored = listener;
}

export function readStoredToken() {
  try {
    const token = JSON.parse(localStorage.getItem(TOKEN_STORAGE_KEY) ?? 'null');
    return token && Date.parse(token.expires_at) > Date.now() + TOKEN_EXPIRY_MARGIN_MS ? token : null;
  } catch {
    return null;
  }
}

/** Pide el código y lo canjea por un token. Varias peticiones a la vez comparten un solo prompt. */
function requestAccessToken() {
  pendingTokenRequest ??= (async () => {
    for (let attempt = 1; attempt <= MAX_ACCESS_CODE_ATTEMPTS; attempt++) {
      const accessCode = prompt(attempt === 1 ? 'Código de acceso para usar el agente:' : 'Código incorrecto. Inténtalo de nuevo:');
      if (!accessCode) throw new Error('Se necesita el código de acceso.');

      const response = await fetch('/api/auth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ access_code: accessCode }),
      });
      const body = await response.json().catch(() => ({}));
      if (response.status === 401) continue;
      if (!response.ok) throw new Error(body.detail ?? body.error ?? `No se pudo obtener el token (${response.status}).`);

      localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify({ access_token: body.access_token, expires_at: body.expires_at }));
      onTokenStored();
      return body;
    }
    throw new Error('Código de acceso incorrecto.');
  })().finally(() => {
    pendingTokenRequest = null;
  });
  return pendingTokenRequest;
}

/** fetch con Authorization: Bearer. Si falta el token o vence (401), pide el código y reintenta una vez. */
export async function fetchWithAuth(url, options = {}, retryOnUnauthorized = true) {
  const authRequired = appState.config?.auth_required;
  const headers = { ...(options.headers ?? {}) };
  if (authRequired) {
    const token = readStoredToken() ?? (await requestAccessToken());
    headers.Authorization = `Bearer ${token.access_token}`;
  }

  const response = await fetch(url, { ...options, headers });
  if (response.status === 401 && authRequired && retryOnUnauthorized) {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    return fetchWithAuth(url, options, false);
  }
  return response;
}

/** GET autenticado que devuelve JSON o lanza un error legible. */
export async function getJson(url) {
  const response = await fetchWithAuth(url);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail ?? body.error ?? `${url}: ${response.status}`);
  }
  return response.json();
}

export function postJson(url, body, extraHeaders = {}) {
  return fetchWithAuth(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...extraHeaders },
    body: JSON.stringify(body),
  });
}

/**
 * Lee un stream NDJSON y llama a `onEvent` por cada línea completa.
 * Solo se busca el salto de línea en el trozo nuevo: los trozos sin salto se acumulan sin re-escanear (O(n)).
 */
export async function readNdjsonStream(response, onEvent) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let partialChunks = [];

  const emitLines = (text) => {
    for (const line of text.split('\n')) if (line.trim()) onEvent(JSON.parse(line));
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    const text = decoder.decode(value, { stream: true });
    const lastNewline = text.lastIndexOf('\n');
    if (lastNewline === -1) {
      partialChunks.push(text);
      continue;
    }
    emitLines(partialChunks.join('') + text.slice(0, lastNewline));
    partialChunks = [text.slice(lastNewline + 1)];
  }
  emitLines(partialChunks.join('') + decoder.decode());
}
