// Dónde viven las sesiones entre peticiones.
// - En local (y en las pruebas): memoria del proceso.
// - En Vercel: Upstash Redis, porque cada petición puede caer en una instancia distinta.
import { Redis } from '@upstash/redis';
import { Session, type SerializedSession } from '../agent/session.js';

/** Duración de una sesión guardada (24 h). */
const SESSION_TTL_SECONDS = 24 * 60 * 60;
/** Duración máxima del candado de un mensaje: un poco más que el máximo de la función (300 s). */
const LOCK_TTL_SECONDS = 330;

export interface SessionStore {
  readonly kind: 'memory' | 'redis';
  load(sessionId: string): Promise<Session | null>;
  save(session: Session): Promise<void>;
  /** Toma el candado de la sesión. Devuelve false si otro mensaje la está procesando. */
  tryLock(sessionId: string): Promise<boolean>;
  unlock(sessionId: string): Promise<void>;
  /** Suma un intento a `key` dentro de una ventana de `windowSeconds` y devuelve el total de la ventana. */
  countAttempt(key: string, windowSeconds: number): Promise<number>;
}

interface AttemptWindow {
  count: number;
  expiresAtMs: number;
}

export class MemorySessionStore implements SessionStore {
  readonly kind = 'memory' as const;
  private sessions = new Map<string, SerializedSession>();
  private locks = new Set<string>();
  private attempts = new Map<string, AttemptWindow>();
  private nextPurgeAtMs = 0;

  async load(sessionId: string) {
    const stored = this.sessions.get(sessionId);
    // Se clona para comportarse igual que Redis (cada petición trabaja sobre su copia).
    return stored ? Session.deserialize(structuredClone(stored)) : null;
  }

  async save(session: Session) {
    this.sessions.set(session.id, structuredClone(session.serialize()));
  }

  async tryLock(sessionId: string) {
    if (this.locks.has(sessionId)) return false;
    this.locks.add(sessionId);
    return true;
  }

  async unlock(sessionId: string) {
    this.locks.delete(sessionId);
  }

  async countAttempt(key: string, windowSeconds: number, nowMs = Date.now()) {
    const windowMs = windowSeconds * 1000;
    this.purgeExpiredAttempts(nowMs, windowMs);
    const current = this.attempts.get(key);
    const window = current && current.expiresAtMs > nowMs ? current : { count: 0, expiresAtMs: nowMs + windowMs };
    window.count++;
    this.attempts.set(key, window);
    return window.count;
  }

  /** Cantidad de ventanas de intentos guardadas (para pruebas). */
  get trackedAttemptKeys(): number {
    return this.attempts.size;
  }

  /**
   * Borra las ventanas vencidas para que el Map no crezca sin límite (una entrada por IP).
   * Recorre el Map como mucho una vez por ventana: costo O(1) amortizado por intento.
   */
  private purgeExpiredAttempts(nowMs: number, windowMs: number) {
    if (nowMs < this.nextPurgeAtMs) return;
    this.nextPurgeAtMs = nowMs + windowMs;
    for (const [key, window] of this.attempts) {
      if (window.expiresAtMs <= nowMs) this.attempts.delete(key);
    }
  }
}

export class RedisSessionStore implements SessionStore {
  readonly kind = 'redis' as const;
  constructor(private readonly redis: Redis) {}

  async load(sessionId: string) {
    const stored = await this.redis.get<SerializedSession>(`sesion:${sessionId}`);
    return stored ? Session.deserialize(stored) : null;
  }

  async save(session: Session) {
    await this.redis.set(`sesion:${session.id}`, session.serialize(), { ex: SESSION_TTL_SECONDS });
  }

  async tryLock(sessionId: string) {
    const reply = await this.redis.set(`lock:${sessionId}`, 1, { nx: true, ex: LOCK_TTL_SECONDS });
    return reply === 'OK';
  }

  async unlock(sessionId: string) {
    await this.redis.del(`lock:${sessionId}`);
  }

  async countAttempt(key: string, windowSeconds: number) {
    const redisKey = `intentos:${key}`;
    // INCR + EXPIRE NX en una transacción: la clave siempre queda con vencimiento,
    // aunque el proceso caiga entre los dos comandos.
    const [count] = await this.redis.multi().incr(redisKey).expire(redisKey, windowSeconds, 'NX').exec<[number, number]>();
    return count;
  }
}

/** Usa Redis si están las variables de la integración de Upstash; si no, memoria. */
export function createSessionStore(env: NodeJS.ProcessEnv = process.env): SessionStore {
  const url = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return new RedisSessionStore(new Redis({ url, token }));
  return new MemorySessionStore();
}
