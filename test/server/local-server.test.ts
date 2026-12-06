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

/** Petición con la ruta tal cual (fetch normaliza "../" antes de enviarla). */
function rawRequest(path: string, method = 'GET'): Promise<{ status: number; body: string; allow?: string }> {
  return new Promise((resolve, reject) => {
    const { port } = server.address() as AddressInfo;
    httpRequest({ host: '127.0.0.1', port, path, method }, (response) => {
      let body = '';
      response.on('data', (chunk) => (body += chunk));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body, allow: response.headers.allow }));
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
  assert.equal((await rawRequest('/%E0%A4%A')).status, 404);
});

test('no se puede salir de public/ con "../"', async () => {
  const paths = [
    '/../package.json',
    '/js/../../package.json',
    '/%2e%2e/package.json',
    '/..%2fpackage.json',
    '/%2e%2e%2f%2e%2e%2fpackage.json',
    '/..%5cpackage.json',
    '/js/..%5c..%5cpackage.json',
    '/%252e%252e/package.json', // doble codificación
    '//package.json',
    '/index.html%00.js', // byte nulo
    '/....//package.json',
  ];
  for (const path of paths) {
    const response = await rawRequest(path);
    assert.ok([403, 404].includes(response.status), `${path} → ${response.status}`);
    assert.ok(!response.body.includes('"dependencies"'), path);
  }
});

test('no hay API: /api/* responde 404', async () => {
  for (const path of ['/api/config', '/api/sessions']) assert.equal((await fetch(`${baseUrl}${path}`)).status, 404, path);
});

test('solo GET y HEAD: cualquier otro método responde 405 y no entrega el archivo', async () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    const response = await rawRequest('/index.html', method);
    assert.equal(response.status, 405, method);
    assert.equal(response.allow, 'GET, HEAD');
    assert.ok(!response.body.includes('<html'), method);
  }
  const head = await rawRequest('/index.html', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
});
