// RedisSessionStore contra un Redis real: el de docker-compose.yml (npm run redis:up) o uno de Upstash.
// Lee KV_REST_API_URL y KV_REST_API_TOKEN del entorno o de .env. Si no están o no responden, se salta.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import '../../src/config.js'; // carga .env
import { Session } from '../../src/agent/session.js';
import { createSessionStore } from '../../src/server/session-store.js';

async function redisUnavailableReason(): Promise<string | false> {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return 'faltan KV_REST_API_URL y KV_REST_API_TOKEN (npm run redis:up y revisa .env)';
  try {
    const response = await fetch(`${url}/ping`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(2000) });
    return response.ok ? false : `Redis respondió ${response.status} en ${url}`;
  } catch {
    return `no responde ${url} (¿está corriendo docker compose?)`;
  }
}

const skip = await redisUnavailableReason();
const store = createSessionStore();

test('el almacén elegido es Redis', { skip }, () => {
  assert.equal(store.kind, 'redis');
});

test('guarda y carga una sesión', { skip }, async () => {
  const session = new Session('CLI-002');
  session.seenOrders.add('TA-1003');
  await store.save(session);

  const loaded = await store.load(session.id);
  assert.ok(loaded);
  assert.equal(loaded.customer.cliente_id, 'CLI-002');
  assert.deepEqual([...loaded.seenOrders], ['TA-1003']);
  assert.equal(await store.load(`no-existe-${randomUUID()}`), null);
});

test('el candado es exclusivo hasta que se libera', { skip }, async () => {
  const sessionId = `prueba-${randomUUID()}`;
  assert.equal(await store.tryLock(sessionId), true);
  assert.equal(await store.tryLock(sessionId), false);
  await store.unlock(sessionId);
  assert.equal(await store.tryLock(sessionId), true);
  await store.unlock(sessionId);
});

test('countAttempt cuenta los intentos de la ventana (MULTI con INCR y EXPIRE NX)', { skip }, async () => {
  const key = `prueba-${randomUUID()}`;
  assert.equal(await store.countAttempt(key, 60), 1);
  assert.equal(await store.countAttempt(key, 60), 2);
  assert.equal(await store.countAttempt(key, 60), 3);
});
