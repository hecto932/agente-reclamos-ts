// Levanta la API en un puerto libre con un modelo falso y un almacén en memoria.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after } from 'node:test';
import type { ModelFactory, ModelResponse } from '../../src/agent/model.js';
import type { AuthConfig } from '../../src/config.js';
import { createApiHandler } from '../../src/server/api.js';
import { MemorySessionStore, type SessionStore } from '../../src/server/session-store.js';
import { fakeTextResponse } from './fake-model.js';

export const TEST_SECRET = 'secreto-de-prueba-con-mas-de-32-bytes-0123456789';
export const AUTH_ENABLED: AuthConfig = { accessCode: 'clase-123', secret: TEST_SECRET, ttlMinutes: 60 };
export const AUTH_DISABLED: AuthConfig = { accessCode: '', secret: '', ttlMinutes: 60 };
export const USER_API_KEY = 'sk-ant-api03-usuarioDePrueba_1234567890';

export interface TestServerOptions {
  auth?: AuthConfig;
  /** El modelo falso lanza este error en cada llamada. */
  modelError?: string;
  /** Respuestas del modelo falso, una por llamada (por defecto, un saludo). */
  responses?: () => ModelResponse[];
  serverKey?: boolean;
  /** Simula un despliegue (como VERCEL=1). */
  isDeployed?: boolean;
  /** Tipo de almacén que informa el servidor (por defecto, memoria). */
  storeKind?: SessionStore['kind'];
}

/** Almacén en memoria que se presenta como Redis, para simular un despliegue bien configurado. */
class RedisLikeMemoryStore extends MemorySessionStore {
  // @ts-expect-error: en las pruebas se fuerza el tipo para no depender de un Redis real.
  override readonly kind = 'redis' as const;
}

const runningServers: Server[] = [];
after(() => runningServers.forEach((server) => server.close()));

export async function startTestServer(options: TestServerOptions = {}) {
  const store = options.storeKind === 'redis' ? new RedisLikeMemoryStore() : new MemorySessionStore();
  const receivedKeys: (string | undefined)[] = [];
  const createModel: ModelFactory = (userApiKey) => {
    receivedKeys.push(userApiKey);
    const responses = options.responses?.() ?? [fakeTextResponse('Hola, ¿en qué te ayudo?')];
    let call = 0;
    return {
      keySource: userApiKey ? 'user' : 'server',
      async createMessage() {
        if (options.modelError) throw new Error(options.modelError);
        return responses[Math.min(call++, responses.length - 1)];
      },
    };
  };

  const handleApi = createApiHandler({
    createModel,
    store,
    auth: options.auth ?? AUTH_DISABLED,
    hasServerKey: () => options.serverKey ?? true,
    isDeployed: options.isDeployed ?? false,
  });
  const server = createServer((request, response) => void handleApi(request, response));
  await new Promise<void>((resolve) => server.listen(0, resolve));
  runningServers.push(server);

  const baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
  return { baseUrl, store, receivedKeys };
}

export function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
}

/** Lee una respuesta NDJSON completa como lista de eventos. */
export async function readEvents(response: Response): Promise<{ type: string; [key: string]: any }[]> {
  return (await response.text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
}

export async function createSession(baseUrl: string, body: Record<string, unknown> = { customer_id: 'CLI-001' }) {
  return (await postJson(`${baseUrl}/api/sessions`, body)).json();
}
