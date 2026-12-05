// Servidor local: solo archivos estáticos con headers de seguridad. No hay API: el agente corre en el navegador.
import assert from 'node:assert/strict';
import { request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { startLocalServer } from '../../src/server/local-server.js';
import { SECURITY_HEADERS } from '../../src/server/security.js';

let server: Server;
let baseUrl: string;

before(async () => {
  const originalLog = console.log;
  console.log = () => {}; // el banner de arranque no aporta a la prueba
  server = startLocalServer(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  console.log = originalLog;
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

/** GET con la ruta tal cual (fetch normaliza "../" antes de enviarla). */
function rawGet(path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const { port } = server.address() as AddressInfo;
    httpRequest({ host: '127.0.0.1', port, path }, (response) => {
      let body = '';
      response.on('data', (chunk) => (body += chunk));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
    })
      .on('error', reject)
      .end();
  });
}

test('/ sirve index.html con los headers de seguridad', async () => {
  const response = await fetch(`${baseUrl}/`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /text\/html/);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) assert.equal(response.headers.get(name), value, name);
  assert.match(await response.text(), /<script type="module" src="\/js\/main.js">/);
});

test('sirve los módulos JS y el CSS con su tipo y los headers de seguridad', async () => {
  const script = await fetch(`${baseUrl}/js/agent.js`);
  assert.match(script.headers.get('content-type') ?? '', /text\/javascript/);
  assert.equal(script.headers.get('content-security-policy'), SECURITY_HEADERS['Content-Security-Policy']);
  assert.match((await fetch(`${baseUrl}/styles.css`)).headers.get('content-type') ?? '', /text\/css/);
});

test('un archivo inexistente o un "%" mal formado responden 404', async () => {
  assert.equal((await fetch(`${baseUrl}/no-existe.js`)).status, 404);
  assert.equal((await rawGet('/%E0%A4%A')).status, 404);
});

test('no se puede salir de public/ con "../"', async () => {
  for (const path of ['/../package.json', '/js/../../package.json', '/%2e%2e/package.json', '/..%2fpackage.json']) {
    const response = await rawGet(path);
    assert.ok([403, 404].includes(response.status), `${path} → ${response.status}`);
    assert.ok(!response.body.includes('"dependencies"'), path);
  }
});

test('no hay API: /api/* responde 404', async () => {
  for (const path of ['/api/config', '/api/sessions']) assert.equal((await fetch(`${baseUrl}${path}`)).status, 404, path);
});
