// Lista blanca de variables que el build mete en el bundle del navegador.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WEB_ENV_KEYS, pickWebEnv } from '../../src/web/web-env.js';

test('la lista blanca no incluye nada que parezca un secreto (MAX_TOKENS y PRESUPUESTO_TOKENS son cantidades)', () => {
  for (const name of WEB_ENV_KEYS) assert.doesNotMatch(name, /KEY|SECRET|PASSWORD|ACCESS|TOKEN(?!S)/i, name);
});

test('pickWebEnv toma solo las variables de la lista blanca que están definidas', () => {
  const picked = pickWebEnv({ MODELO: 'claude-haiku-5-5', ANTHROPIC_API_KEY: 'sk-ant-api03-secreta-1234567890', HOY: '', VERCEL_GIT_COMMIT_SHA: 'abc123' });
  assert.deepEqual(picked, { MODELO: 'claude-haiku-5-5', VERCEL_GIT_COMMIT_SHA: 'abc123' });
});
