// Punto de entrada de la función de Vercel: todas las rutas /api/* llegan aquí.
// Se empaqueta con esbuild (scripts/build-vercel.ts); los archivos de public/ los sirve Vercel.
import { createAnthropicModel } from './agent/model.js';
import { getAuthConfig } from './config.js';
import { createApiHandler } from './server/api.js';
import { findConfigProblems } from './server/config-check.js';
import { createSessionStore } from './server/session-store.js';

const store = createSessionStore();

// Al arrancar en frío se avisa en los logs de Vercel; la API además responde 500 con el motivo.
for (const problem of findConfigProblems({ auth: getAuthConfig(), storeKind: store.kind, isDeployed: true })) {
  console.error(`[configuración] ${problem}`);
}

export default createApiHandler({ createModel: createAnthropicModel, store, isDeployed: true });
