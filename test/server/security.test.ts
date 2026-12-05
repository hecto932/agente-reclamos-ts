// Headers de seguridad y manejo de API keys.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { API_KEY_PATTERN, SECURITY_HEADERS, redactApiKeys } from '../../src/server/security.js';

test('la CSP solo permite recursos propios y no permite scripts inline ni iframes', () => {
  const csp = SECURITY_HEADERS['Content-Security-Policy'];
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /base-uri 'none'/);
  assert.ok(!/script-src[^;]*unsafe-inline/.test(csp));
  assert.equal(SECURITY_HEADERS['X-Content-Type-Options'], 'nosniff');
  assert.equal(SECURITY_HEADERS['Referrer-Policy'], 'no-referrer');
  assert.equal(SECURITY_HEADERS['Cross-Origin-Opener-Policy'], 'same-origin');
});

test('la página solo puede conectarse a la API de Anthropic: ni siquiera a su propio servidor', () => {
  const connectSrc = SECURITY_HEADERS['Content-Security-Policy'].split(';').map((part) => part.trim()).find((part) => part.startsWith('connect-src'));
  assert.equal(connectSrc, 'connect-src https://api.anthropic.com');
});

test('API_KEY_PATTERN acepta keys con formato válido y rechaza el resto', () => {
  assert.ok(API_KEY_PATTERN.test('sk-ant-api03-usuarioDePrueba_1234567890'));
  for (const value of ['', 'sk-ant-', 'sk-ant-corta', 'sk-ant-con espacios 123456', 'otra-key-1234567890123', `sk-ant-${'a'.repeat(300)}`]) {
    assert.ok(!API_KEY_PATTERN.test(value), value);
  }
});

test('redactApiKeys tapa todas las keys de un texto y deja el resto', () => {
  assert.equal(redactApiKeys('a sk-ant-abc_DEF-123 b'), 'a sk-ant-*** b');
  assert.equal(redactApiKeys('sk-ant-uno y sk-ant-dos'), 'sk-ant-*** y sk-ant-***');
  assert.equal(redactApiKeys('sin keys'), 'sin keys');
});
