// Cliente de la API de la UI: stream NDJSON y bearer token (con fetch, localStorage y prompt simulados).
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

interface ApiClientModule {
  readNdjsonStream: (response: { body: ReadableStream<Uint8Array> }, onEvent: (event: unknown) => void) => Promise<void>;
  fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>;
  getJson: (url: string) => Promise<unknown>;
  readStoredToken: () => { access_token: string; expires_at: string } | null;
  setTokenStoredListener: (listener: () => void) => void;
}

// Rutas no literales: TypeScript no intenta tipar los archivos JS de la UI.
const apiClientPath: string = '../../public/js/api-client.js';
const statePath: string = '../../public/js/state.js';
const apiClient = (await import(apiClientPath)) as ApiClientModule;
const { appState } = (await import(statePath)) as { appState: { config: { auth_required: boolean } | null } };

const TOKEN_KEY = 'ta.auth_token';

// ---------- dobles de los globales del navegador ----------

const storage = new Map<string, string>();
let promptAnswers: (string | null)[] = [];
let promptCount = 0;
let fetchHandler: (url: string, init: RequestInit) => Response | Promise<Response> = () => new Response('{}');
const fetchCalls: { url: string; init: RequestInit }[] = [];

function defineGlobal(name: string, value: unknown) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
defineGlobal('localStorage', {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => void storage.set(key, value),
  removeItem: (key: string) => void storage.delete(key),
});
defineGlobal('prompt', () => {
  promptCount++;
  return promptAnswers.shift() ?? null;
});
defineGlobal('fetch', async (url: string, init: RequestInit = {}) => {
  fetchCalls.push({ url, init });
  return fetchHandler(url, init);
});

beforeEach(() => {
  storage.clear();
  promptAnswers = [];
  promptCount = 0;
  fetchCalls.length = 0;
  appState.config = { auth_required: true };
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const inOneHour = () => new Date(Date.now() + 3600_000).toISOString();
const authHeaderOf = (call: { init: RequestInit }) => (call.init.headers as Record<string, string> | undefined)?.Authorization;

/** Servidor falso: canjea "clase-123" por un token y exige ese token en el resto de rutas. */
function fakeServer(validToken = 'token-1') {
  return (url: string, init: RequestInit) => {
    if (url === '/api/auth/token') {
      const { access_code } = JSON.parse(String(init.body));
      return access_code === 'clase-123' ? json(200, { access_token: validToken, expires_at: inOneHour() }) : json(401, { error: 'invalid_access_code' });
    }
    const authorization = (init.headers as Record<string, string>)?.Authorization;
    return authorization === `Bearer ${validToken}` ? json(200, { ok: true }) : json(401, { error: 'invalid_token' });
  };
}

// ---------- readNdjsonStream ----------

function streamOf(chunks: (string | Uint8Array)[]) {
  const encoder = new TextEncoder();
  return {
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk);
        controller.close();
      },
    }),
  };
}

async function readAll(chunks: (string | Uint8Array)[]) {
  const events: unknown[] = [];
  await apiClient.readNdjsonStream(streamOf(chunks), (event) => events.push(event));
  return events;
}

test('readNdjsonStream entrega cada línea completa, sin importar cómo vengan partidos los trozos', async () => {
  const lines = [{ type: 'a' }, { type: 'b', text: 'hola' }, { type: 'c' }];
  const ndjson = lines.map((line) => JSON.stringify(line)).join('\n') + '\n';
  assert.deepEqual(await readAll([ndjson]), lines, 'un solo trozo');
  assert.deepEqual(await readAll(ndjson.split('')), lines, 'un carácter por trozo');
  assert.deepEqual(await readAll([ndjson.slice(0, 5), ndjson.slice(5, 30), ndjson.slice(30)]), lines, 'cortes arbitrarios');
});

test('readNdjsonStream procesa la última línea aunque no termine en salto y salta líneas vacías', async () => {
  assert.deepEqual(await readAll(['{"n":1}\n\n  \n{"n":2}']), [{ n: 1 }, { n: 2 }]);
  assert.deepEqual(await readAll([]), []);
});

test('readNdjsonStream decodifica bien un carácter multibyte partido entre dos trozos', async () => {
  const bytes = new TextEncoder().encode('{"text":"cañón"}\n');
  const middleOfEnye = bytes.indexOf(0xc3) + 1;
  assert.deepEqual(await readAll([bytes.slice(0, middleOfEnye), bytes.slice(middleOfEnye)]), [{ text: 'cañón' }]);
});

// ---------- bearer token ----------

test('sin acceso protegido no pide código ni manda Authorization', async () => {
  appState.config = { auth_required: false };
  fetchHandler = () => json(200, {});
  await apiClient.fetchWithAuth('/api/customers');
  assert.equal(promptCount, 0);
  assert.equal(authHeaderOf(fetchCalls[0]), undefined);
});

test('sin token pide el código, lo canjea, lo guarda (sin el código) y avisa a la UI', async () => {
  fetchHandler = fakeServer();
  promptAnswers = ['clase-123'];
  let notified = 0;
  apiClient.setTokenStoredListener(() => notified++);

  const response = await apiClient.fetchWithAuth('/api/customers');
  assert.equal(response.status, 200);
  assert.equal(authHeaderOf(fetchCalls.at(-1)!), 'Bearer token-1');
  assert.equal(notified, 1);
  assert.ok(!storage.get(TOKEN_KEY)!.includes('clase-123'), 'el código de acceso no se guarda');
  assert.equal(apiClient.readStoredToken()?.access_token, 'token-1');
});

test('un código incorrecto se vuelve a pedir; tras 3 intentos falla', async () => {
  fetchHandler = fakeServer();
  promptAnswers = ['mal', 'clase-123'];
  assert.equal((await apiClient.fetchWithAuth('/api/customers')).status, 200);
  assert.equal(promptCount, 2);

  storage.clear();
  promptCount = 0;
  promptAnswers = ['mal', 'mal', 'mal', 'clase-123'];
  await assert.rejects(apiClient.fetchWithAuth('/api/customers'), /Código de acceso incorrecto/);
  assert.equal(promptCount, 3);
});

test('cancelar el prompt rechaza la petición', async () => {
  fetchHandler = fakeServer();
  promptAnswers = [null];
  await assert.rejects(apiClient.fetchWithAuth('/api/customers'), /Se necesita el código de acceso/);
});

test('varias peticiones simultáneas sin token comparten un solo prompt', async () => {
  fetchHandler = fakeServer();
  promptAnswers = ['clase-123'];
  const responses = await Promise.all([apiClient.fetchWithAuth('/a'), apiClient.fetchWithAuth('/b'), apiClient.fetchWithAuth('/c')]);
  assert.deepEqual(responses.map((response) => response.status), [200, 200, 200]);
  assert.equal(promptCount, 1);
  assert.equal(fetchCalls.filter((call) => call.url === '/api/auth/token').length, 1);
});

test('un 401 con un token guardado lo descarta, pide uno nuevo y reintenta una sola vez', async () => {
  storage.set(TOKEN_KEY, JSON.stringify({ access_token: 'revocado', expires_at: inOneHour() }));
  fetchHandler = fakeServer('token-nuevo');
  promptAnswers = ['clase-123'];
  assert.equal((await apiClient.fetchWithAuth('/api/customers')).status, 200);
  assert.equal(authHeaderOf(fetchCalls.at(-1)!), 'Bearer token-nuevo');

  // El servidor canjea tokens pero rechaza siempre la ruta: se reintenta una vez y se devuelve el 401.
  const tokenOnly = fakeServer('token-que-no-sirve');
  fetchHandler = (url, init) => (url === '/api/auth/token' ? tokenOnly(url, init) : json(401, { error: 'invalid_token' }));
  promptCount = 0;
  promptAnswers = ['clase-123'];
  fetchCalls.length = 0;
  assert.equal((await apiClient.fetchWithAuth('/api/customers')).status, 401, 'no reintenta en bucle');
  assert.equal(promptCount, 1);
  assert.equal(fetchCalls.filter((call) => call.url === '/api/customers').length, 2);
});

test('readStoredToken ignora tokens vencidos, a punto de vencer o corruptos', () => {
  storage.set(TOKEN_KEY, JSON.stringify({ access_token: 't', expires_at: new Date(Date.now() - 1000).toISOString() }));
  assert.equal(apiClient.readStoredToken(), null);
  storage.set(TOKEN_KEY, JSON.stringify({ access_token: 't', expires_at: new Date(Date.now() + 2000).toISOString() }));
  assert.equal(apiClient.readStoredToken(), null, 'margen de 5 s');
  storage.set(TOKEN_KEY, '{no es json');
  assert.equal(apiClient.readStoredToken(), null);
});

test('getJson lanza el detalle del error del servidor', async () => {
  appState.config = { auth_required: false };
  fetchHandler = () => json(404, { error: 'not_found', detail: 'La sesión no existe.' });
  await assert.rejects(apiClient.getJson('/api/sessions/x'), /La sesión no existe/);
  fetchHandler = () => new Response('caído', { status: 502 });
  await assert.rejects(apiClient.getJson('/api/x'), /\/api\/x: 502/);
});
