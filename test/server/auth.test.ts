// Bearer token firmado con HMAC: emisión, verificación y lectura del header.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { issueToken, parseBearerHeader, safeEqual, verifyToken } from '../../src/server/auth.js';
import { AUTH_ENABLED, TEST_SECRET } from '../support/http-server.js';

test('un token válido se verifica y trae su vencimiento', () => {
  const now = Date.UTC(2026, 11, 1, 12, 0, 0);
  const token = issueToken(AUTH_ENABLED, now);
  assert.equal(token.token_type, 'Bearer');
  assert.equal(token.expires_in, 3600);
  assert.equal(token.expires_at, '2026-12-01T13:00:00.000Z');
  assert.equal(verifyToken(token.access_token, TEST_SECRET, now), 'ok');
});

test('dos tokens emitidos en el mismo instante son distintos (jti único)', () => {
  const now = Date.now();
  assert.notEqual(issueToken(AUTH_ENABLED, now).access_token, issueToken(AUTH_ENABLED, now).access_token);
});

test('un token vence exactamente al cumplirse su duración', () => {
  const now = Date.UTC(2026, 11, 1);
  const { access_token } = issueToken(AUTH_ENABLED, now);
  assert.equal(verifyToken(access_token, TEST_SECRET, now + 3600 * 1000 - 1), 'ok');
  assert.equal(verifyToken(access_token, TEST_SECRET, now + 3600 * 1000), 'expired_token');
});

test('un token alterado, malformado o firmado con otro secreto es inválido', () => {
  const now = Date.now();
  const { access_token } = issueToken(AUTH_ENABLED, now);
  const [payload, signature] = access_token.split('.');

  assert.equal(verifyToken(`${payload}.${signature.slice(0, -2)}xx`, TEST_SECRET, now), 'invalid_token');
  assert.equal(verifyToken(access_token, 'otro-secreto', now), 'invalid_token');
  for (const malformed of ['basura', '', '.', `${payload}.`, `.${signature}`, `${access_token}.extra`]) {
    assert.equal(verifyToken(malformed, TEST_SECRET, now), 'invalid_token', malformed);
  }
});

test('un payload modificado (por ejemplo, para alargar el vencimiento) invalida la firma', () => {
  const now = Date.now();
  const { access_token } = issueToken(AUTH_ENABLED, now);
  const [payload, signature] = access_token.split('.');
  const extended = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  extended.exp += 365 * 24 * 3600;
  const forgedPayload = Buffer.from(JSON.stringify(extended)).toString('base64url');
  assert.equal(verifyToken(`${forgedPayload}.${signature}`, TEST_SECRET, now), 'invalid_token');
});

test('parseBearerHeader extrae el token y rechaza otros esquemas', () => {
  assert.equal(parseBearerHeader('Bearer abc.def'), 'abc.def');
  assert.equal(parseBearerHeader('bearer   abc.def  '), 'abc.def');
  for (const value of [undefined, '', 'Basic abc', 'Bearer', 'Bearer a b', 'abc.def']) {
    assert.equal(parseBearerHeader(value), null, String(value));
  }
});

test('safeEqual compara textos de cualquier largo', () => {
  assert.equal(safeEqual('clase-123', 'clase-123'), true);
  assert.equal(safeEqual('clase-123', 'clase-124'), false);
  assert.equal(safeEqual('corto', 'un texto bastante más largo'), false);
  assert.equal(safeEqual('', ''), true);
});
