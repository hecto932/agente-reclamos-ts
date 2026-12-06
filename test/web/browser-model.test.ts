// Modelo del navegador: la key va directo a api.anthropic.com y a ningún otro sitio.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBrowserModel } from '../../src/web/browser-model.js';
import { fakeTextResponse } from '../support/fake-model.js';

const USER_API_KEY = 'sk-ant-api03-usuarioDePrueba_1234567890';

/** fetch falso que anota cada petición y responde como la API de Messages. */
function recordingFetch(status = 200, body: unknown = fakeTextResponse('hola')) {
  const requests: { url: string; headers: Headers }[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init); // une los headers vengan en el Request o en init
    requests.push({ url: request.url, headers: request.headers });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  return { fetch, requests };
}

const request = { model: 'claude-test', max_tokens: 10, messages: [{ role: 'user' as const, content: 'hola' }] };

test('la petición va a https://api.anthropic.com con la key y el header de acceso desde el navegador, aunque el entorno pida otra URL', async () => {
  const { fetch, requests } = recordingFetch();
  const originalBaseUrl = process.env.ANTHROPIC_BASE_URL;
  process.env.ANTHROPIC_BASE_URL = 'https://otro-servidor.example';
  const model = createBrowserModel(USER_API_KEY, { fetch });
  if (originalBaseUrl === undefined) delete process.env.ANTHROPIC_BASE_URL;
  else process.env.ANTHROPIC_BASE_URL = originalBaseUrl;
  assert.equal(model.keySource, 'user');

  const response = await model.createMessage(request);
  assert.equal(response.content[0].type, 'text');
  assert.equal(requests.length, 1);
  assert.equal(new URL(requests[0].url).origin, 'https://api.anthropic.com');
  // Esta versión del SDK manda la key como Bearer.
  assert.equal(requests[0].headers.get('authorization'), `Bearer ${USER_API_KEY}`);
  assert.equal(requests[0].headers.get('anthropic-dangerous-direct-browser-access'), 'true');
});

test('una key rechazada se traduce a un mensaje claro que no repite la key', async () => {
  const { fetch } = recordingFetch(401, { type: 'error', error: { type: 'authentication_error', message: `invalid x-api-key ${USER_API_KEY}` } });
  const model = createBrowserModel(USER_API_KEY, { fetch, maxRetries: 0 });
  await assert.rejects(model.createMessage(request), (error: Error) => {
    assert.equal(error.message, 'API key inválida, vencida o deshabilitada.');
    return true;
  });
});

test('ninguna opción pasada en runtime puede cambiar el destino ni la key', async () => {
  const { fetch, requests } = recordingFetch();
  // Los tipos solo dejan pasar fetch y maxRetries; esto simula un llamador sin tipos.
  const hostileOptions = { fetch, baseURL: 'https://otro-servidor.example', apiKey: 'sk-ant-api03-otraKeyDistinta_1234567890' } as never;
  await createBrowserModel(USER_API_KEY, hostileOptions).createMessage(request);
  assert.equal(new URL(requests[0].url).origin, 'https://api.anthropic.com');
  assert.equal(requests[0].headers.get('authorization'), `Bearer ${USER_API_KEY}`);
});

test('la señal de cancelación llega a la petición de red', async () => {
  const controller = new AbortController();
  const fetch = (_input: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
  const pending = createBrowserModel(USER_API_KEY, { fetch, maxRetries: 0 }).createMessage(request, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, /Turno cancelado/);
});
