// Headers de seguridad y manejo de API keys.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { API_KEY_PATTERN, META_CONTENT_SECURITY_POLICY, SECURITY_HEADERS, containsApiKey, isValidApiKey, redactApiKeys } from '../../src/server/security.js';

test('la CSP solo permite recursos propios y no permite scripts inline ni iframes', () => {
  const csp = SECURITY_HEADERS['Content-Security-Policy'];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.match(csp, /style-src 'self'(;|$)/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /base-uri 'none'/);
  assert.match(csp, /form-action 'none'/);
  // Sin 'self' en imágenes ni workers: no sirven para mandar datos al propio hosting (test/e2e/exfiltracion.e2e.ts).
  assert.match(csp, /img-src data:(;|$)/);
  assert.match(csp, /worker-src 'none'/);
  assert.match(csp, /require-trusted-types-for 'script'; trusted-types ta-html(;|$)/);
  assert.ok(!/unsafe-inline|unsafe-eval/.test(csp));
  assert.equal(SECURITY_HEADERS['X-Content-Type-Options'], 'nosniff');
  assert.equal(SECURITY_HEADERS['Referrer-Policy'], 'no-referrer');
  assert.equal(SECURITY_HEADERS['Cross-Origin-Opener-Policy'], 'same-origin');
  assert.equal(SECURITY_HEADERS['Cross-Origin-Resource-Policy'], 'same-origin');
  assert.equal(SECURITY_HEADERS['X-Frame-Options'], 'DENY');
  assert.match(SECURITY_HEADERS['Strict-Transport-Security'], /^max-age=\d{8,}/);
  assert.match(SECURITY_HEADERS['Permissions-Policy'], /camera=\(\)/);
});

test('public/index.html lleva la misma CSP en un <meta>, antes de cualquier recurso', () => {
  const html = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');
  const meta = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/);
  assert.ok(meta, 'falta el <meta> con la CSP');
  assert.equal(meta[1], META_CONTENT_SECURITY_POLICY);
  // Es la del header sin frame-ancestors (no vale en <meta>).
  assert.equal(`${META_CONTENT_SECURITY_POLICY}; frame-ancestors 'none'`, SECURITY_HEADERS['Content-Security-Policy']);
  assert.ok(html.indexOf('http-equiv="Content-Security-Policy"') < html.search(/<link|<script/));
});

test('el campo de la API key pide a navegador y gestores de contraseñas que no la guarden', () => {
  const html = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');
  const input = html.match(/<input id="api-key-input"[^>]*>/s)?.[0] ?? '';
  for (const attribute of ['autocomplete="off"', 'data-1p-ignore', 'data-lpignore="true"', 'data-bwignore']) {
    assert.ok(input.includes(attribute), attribute);
  }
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

test('isValidApiKey acepta la key con espacios alrededor y rechaza lo que no es texto', () => {
  assert.ok(isValidApiKey('  sk-ant-api03-usuarioDePrueba_1234567890\n'));
  for (const value of [null, undefined, 42, '', 'sk-ant-corta', 'otra-key-1234567890123']) assert.ok(!isValidApiKey(value), String(value));
});

test('containsApiKey detecta una key dentro de un texto, pero no la sola mención del prefijo', () => {
  assert.ok(containsApiKey('mi key es sk-ant-api03-usuarioDePrueba_1234567890, ¿sirve?'));
  assert.ok(containsApiKey('sk-ant-api03-usuarioDePrueba_1234567890'));
  for (const text of ['hola', 'mi key empieza con sk-ant-', 'las keys son sk-ant-api03', '']) assert.ok(!containsApiKey(text), text);
  // Sin estado entre llamadas (una expresión con /g lo tendría).
  assert.ok(containsApiKey('sk-ant-api03-usuarioDePrueba_1234567890') && containsApiKey('sk-ant-api03-usuarioDePrueba_1234567890'));
});
