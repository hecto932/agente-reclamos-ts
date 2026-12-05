// Almacén de sesiones: memoria (local y pruebas) y Redis (Vercel, con un cliente falso).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Session } from '../../src/agent/session.js';
import type { Redis } from '@upstash/redis';
import { MemorySessionStore, RedisSessionStore, createSessionStore } from '../../src/server/session-store.js';

test('countAttempt cuenta dentro de la ventana y reinicia al vencer', async () => {
  const store = new MemorySessionStore();
  const start = 1_000_000;
  assert.equal(await store.countAttempt('ip-1', 60, start), 1);
  assert.equal(await store.countAttempt('ip-1', 60, start + 1_000), 2);
  assert.equal(await store.countAttempt('ip-1', 60, start + 61_000), 1, 'la ventana venció');
});

test('countAttempt purga las ventanas vencidas: el Map no crece sin límite', async () => {
  const store = new MemorySessionStore();
  const start = 1_000_000;
  for (let ip = 0; ip < 100; ip++) await store.countAttempt(`ip-${ip}`, 60, start);
  assert.equal(store.trackedAttemptKeys, 100);

  await store.countAttempt('ip-nueva', 60, start + 61_000);
  assert.equal(store.trackedAttemptKeys, 1, 'solo queda la ventana vigente');
});

test('el almacén devuelve copias: cambiar una sesión cargada no toca la guardada', async () => {
  const store = new MemorySessionStore();
  const session = new Session('CLI-001');
  await store.save(session);

  const loaded = (await store.load(session.id))!;
  loaded.seenOrders.add('TA-1001');
  assert.equal((await store.load(session.id))!.seenOrders.size, 0);
  assert.equal(await store.load('no-existe'), null);
});

test('el candado es exclusivo hasta que se libera', async () => {
  const store = new MemorySessionStore();
  assert.equal(await store.tryLock('s1'), true);
  assert.equal(await store.tryLock('s1'), false);
  await store.unlock('s1');
  assert.equal(await store.tryLock('s1'), true);
});

// ---------- Redis (cliente falso que guarda en memoria y anota los comandos) ----------

function fakeRedis() {
  const data = new Map<string, unknown>();
  const commands: string[] = [];
  const client = {
    async get(key: string) {
      commands.push(`GET ${key}`);
      return data.has(key) ? structuredClone(data.get(key)) : null;
    },
    async set(key: string, value: unknown, options: { ex?: number; nx?: boolean } = {}) {
      commands.push(`SET ${key}${options.nx ? ' NX' : ''}${options.ex ? ` EX ${options.ex}` : ''}`);
      if (options.nx && data.has(key)) return null;
      data.set(key, structuredClone(value));
      return 'OK';
    },
    async del(key: string) {
      commands.push(`DEL ${key}`);
      data.delete(key);
      return 1;
    },
    multi() {
      const queued: (() => number)[] = [];
      const transaction = {
        incr(key: string) {
          queued.push(() => {
            commands.push(`INCR ${key}`);
            const next = Number(data.get(key) ?? 0) + 1;
            data.set(key, next);
            return next;
          });
          return transaction;
        },
        expire(key: string, seconds: number, option: string) {
          queued.push(() => {
            commands.push(`EXPIRE ${key} ${seconds} ${option}`);
            return 1;
          });
          return transaction;
        },
        async exec() {
          commands.push('MULTI/EXEC');
          return queued.map((run) => run());
        },
      };
      return transaction;
    },
  };
  return { redis: client as unknown as Redis, commands };
}

test('RedisSessionStore guarda la sesión con TTL de 24 h y la recupera', async () => {
  const { redis, commands } = fakeRedis();
  const store = new RedisSessionStore(redis);
  const session = new Session('CLI-002');
  session.seenOrders.add('TA-2001');
  await store.save(session);

  assert.ok(commands.includes(`SET sesion:${session.id} EX 86400`));
  const loaded = (await store.load(session.id))!;
  assert.deepEqual(loaded.toState(), session.toState());
  assert.equal(await store.load('no-existe'), null);
});

test('RedisSessionStore usa SET NX con vencimiento como candado', async () => {
  const { redis, commands } = fakeRedis();
  const store = new RedisSessionStore(redis);
  assert.equal(await store.tryLock('s1'), true);
  assert.equal(await store.tryLock('s1'), false);
  assert.ok(commands.includes('SET lock:s1 NX EX 330'));
  await store.unlock('s1');
  assert.equal(await store.tryLock('s1'), true);
});

test('RedisSessionStore cuenta intentos con INCR + EXPIRE NX en una sola transacción', async () => {
  const { redis, commands } = fakeRedis();
  const store = new RedisSessionStore(redis);
  assert.equal(await store.countAttempt('token:1.2.3.4', 60), 1);
  assert.equal(await store.countAttempt('token:1.2.3.4', 60), 2);
  assert.deepEqual(commands.slice(0, 3), ['MULTI/EXEC', 'INCR intentos:token:1.2.3.4', 'EXPIRE intentos:token:1.2.3.4 60 NX']);
});

test('createSessionStore usa Redis solo si están la URL y el token', () => {
  assert.equal(createSessionStore({}).kind, 'memory');
  assert.equal(createSessionStore({ KV_REST_API_URL: 'https://x.upstash.io' }).kind, 'memory');
  assert.equal(createSessionStore({ KV_REST_API_URL: 'https://x.upstash.io', KV_REST_API_TOKEN: 't' }).kind, 'redis');
  assert.equal(createSessionStore({ UPSTASH_REDIS_REST_URL: 'https://x.upstash.io', UPSTASH_REDIS_REST_TOKEN: 't' }).kind, 'redis');
});
