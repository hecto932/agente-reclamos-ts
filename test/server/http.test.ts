// Utilidades HTTP: lectura del cuerpo, IP del cliente y ruta reescrita por Vercel.
import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { HttpError, MAX_BODY_BYTES, getClientIp, getHeader, readJsonBody, resolveApiPath } from '../../src/server/http.js';

/** Petición falsa: un stream con el cuerpo dado, partido en trozos. */
function fakeRequest(chunks: (string | Buffer)[], headers: Record<string, string | string[]> = {}, remoteAddress?: string) {
  return Object.assign(Readable.from(chunks), { headers, socket: { remoteAddress } }) as unknown as IncomingMessage;
}

test('readJsonBody lee un objeto JSON partido en varios trozos (incluso a mitad de un carácter)', async () => {
  const bytes = Buffer.from(JSON.stringify({ text: 'mañana' }));
  const middleOfEnye = bytes.indexOf(0xc3) + 1;
  assert.deepEqual(await readJsonBody(fakeRequest([bytes.subarray(0, middleOfEnye), bytes.subarray(middleOfEnye)])), { text: 'mañana' });
});

test('readJsonBody devuelve {} para cuerpos vacíos, inválidos o que no son objetos', async () => {
  for (const body of ['', 'no es json', '[1,2]', '"texto"', 'null', '42']) {
    assert.deepEqual(await readJsonBody(fakeRequest(body ? [body] : [])), {}, body);
  }
});

test('readJsonBody corta con 413 en cuanto el cuerpo supera el límite en bytes', async () => {
  const chunk = Buffer.alloc(MAX_BODY_BYTES / 4, 'a');
  await assert.rejects(
    readJsonBody(fakeRequest([chunk, chunk, chunk, chunk, Buffer.from('b')])),
    (error: unknown) => error instanceof HttpError && error.status === 413,
  );
  assert.deepEqual(await readJsonBody(fakeRequest([`{"a":"${'x'.repeat(MAX_BODY_BYTES - 8)}"}`])), { a: 'x'.repeat(MAX_BODY_BYTES - 8) });
});

test('getHeader devuelve el primer valor de un header repetido', () => {
  const request = fakeRequest([], { 'x-uno': 'a', 'x-varios': ['b', 'c'] });
  assert.equal(getHeader(request, 'x-uno'), 'a');
  assert.equal(getHeader(request, 'x-varios'), 'b');
  assert.equal(getHeader(request, 'x-falta'), undefined);
});

test('getClientIp usa la primera IP de x-forwarded-for, luego el socket', () => {
  assert.equal(getClientIp(fakeRequest([], { 'x-forwarded-for': ' 203.0.113.7 , 10.0.0.1' }, '127.0.0.1')), '203.0.113.7');
  assert.equal(getClientIp(fakeRequest([], {}, '127.0.0.1')), '127.0.0.1');
  assert.equal(getClientIp(fakeRequest([], {})), 'desconocida');
});

test('resolveApiPath reconstruye la ruta reescrita por Vercel y deja igual la ruta local', () => {
  const resolve = (url: string) => resolveApiPath(new URL(url, 'http://localhost'));
  assert.equal(resolve('/api?__path=/sessions/abc/messages'), '/api/sessions/abc/messages');
  assert.equal(resolve('/api/?__path=customers'), '/api/customers');
  assert.equal(resolve('/api/customers'), '/api/customers');
  assert.equal(resolve('/api/customers?__path=/otra'), '/api/customers', 'solo se reescribe /api');
  assert.equal(resolve('/api'), '/api');
});
