// Chequeo de configuración: qué falta para que la API atienda sin quedar abierta ni perder sesiones.
// Si hay problemas, la API falla cerrada (500 server_misconfigured) y GET /api/config los lista.
import type { AuthConfig } from '../config.js';
import type { SessionStore } from './session-store.js';

/** Largo mínimo del secreto que firma los tokens (HMAC-SHA256). */
export const MIN_SECRET_BYTES = 32;

export interface ConfigCheckInput {
  auth: AuthConfig;
  storeKind: SessionStore['kind'];
  /** true en un despliegue (Vercel define VERCEL=1): ahí el acceso y Redis son obligatorios. */
  isDeployed: boolean;
}

/** Devuelve los problemas de configuración, uno por elemento. Lista vacía = todo bien. */
export function findConfigProblems({ auth, storeKind, isDeployed }: ConfigCheckInput): string[] {
  const problems: string[] = [];
  if (isDeployed && !auth.accessCode) {
    problems.push('Falta ACCESS_CODE: en un despliegue la API no puede quedar abierta.');
  }
  if (auth.accessCode && Buffer.byteLength(auth.secret) < MIN_SECRET_BYTES) {
    problems.push(
      `AUTH_TOKEN_SECRET falta o tiene menos de ${MIN_SECRET_BYTES} bytes. Genéralo con: ` +
        `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`,
    );
  }
  if (isDeployed && storeKind === 'memory') {
    problems.push(
      'Faltan KV_REST_API_URL y KV_REST_API_TOKEN: conecta Upstash Redis al proyecto (Storage → Upstash). ' +
        'Sin Redis, las sesiones se pierden entre instancias.',
    );
  }
  return problems;
}
