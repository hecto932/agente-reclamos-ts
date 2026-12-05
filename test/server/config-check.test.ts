// Chequeo de configuración: qué falta para que la API pueda atender sin quedar abierta ni perder sesiones.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AuthConfig } from '../../src/config.js';
import { findConfigProblems } from '../../src/server/config-check.js';
import { AUTH_DISABLED, AUTH_ENABLED } from '../support/http-server.js';

const withSecret = (secret: string): AuthConfig => ({ ...AUTH_ENABLED, secret });

test('en local, sin código de acceso y en memoria, no hay problemas', () => {
  assert.deepEqual(findConfigProblems({ auth: AUTH_DISABLED, storeKind: 'memory', isDeployed: false }), []);
});

test('con código de acceso, el secreto debe tener 32 bytes o más (también en local)', () => {
  const [empty] = findConfigProblems({ auth: withSecret(''), storeKind: 'memory', isDeployed: false });
  assert.match(empty, /AUTH_TOKEN_SECRET/);
  assert.equal(findConfigProblems({ auth: withSecret('a'.repeat(31)), storeKind: 'memory', isDeployed: false }).length, 1);
  assert.deepEqual(findConfigProblems({ auth: withSecret('a'.repeat(32)), storeKind: 'memory', isDeployed: false }), []);
  // Se cuentan bytes, no caracteres: 16 "ñ" son 32 bytes en UTF-8.
  assert.deepEqual(findConfigProblems({ auth: withSecret('ñ'.repeat(16)), storeKind: 'memory', isDeployed: false }), []);
});

test('desplegado sin ACCESS_CODE: la API no puede quedar abierta', () => {
  const problems = findConfigProblems({ auth: AUTH_DISABLED, storeKind: 'redis', isDeployed: true });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /ACCESS_CODE/);
});

test('desplegado con sesiones en memoria: falta Redis', () => {
  const problems = findConfigProblems({ auth: AUTH_ENABLED, storeKind: 'memory', isDeployed: true });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /KV_REST_API_URL/);
});

test('desplegado y bien configurado: sin problemas', () => {
  assert.deepEqual(findConfigProblems({ auth: AUTH_ENABLED, storeKind: 'redis', isDeployed: true }), []);
});

test('informa todos los problemas a la vez', () => {
  const problems = findConfigProblems({ auth: { ...AUTH_DISABLED, accessCode: '' }, storeKind: 'memory', isDeployed: true });
  assert.equal(problems.length, 2);
  const short = findConfigProblems({ auth: withSecret('corto'), storeKind: 'memory', isDeployed: true });
  assert.equal(short.length, 2);
});
