// Opciones de esbuild para el motor del navegador (src/web/engine.ts → engine.js).
// Las comparten scripts/build-web.ts, scripts/dev.ts y scripts/build-vercel.ts.
import type { BuildOptions } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { pickWebEnv } from '../src/web/web-env.js';

export const projectRoot = fileURLToPath(new URL('..', import.meta.url));
export const DEFAULT_ENGINE_OUTFILE = `${projectRoot}public/build/engine.js`;

/** `env`: de dónde salen las variables de la lista blanca (por defecto, el entorno del proceso). */
export function webBuildOptions(outfile = DEFAULT_ENGINE_OUTFILE, env: Record<string, string | undefined> = process.env): BuildOptions {
  return {
    entryPoints: [`${projectRoot}src/web/engine.ts`],
    outfile,
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    minify: true,
    // Con el sourcemap, DevTools → Fuentes muestra el TypeScript original: cualquiera puede leer
    // el código que maneja su key. El navegador solo lo descarga si las DevTools están abiertas.
    sourcemap: 'linked',
    legalComments: 'none',
    // Solo la lista blanca de src/web/web-env.ts entra al bundle: nunca keys ni secretos del entorno.
    define: { __WEB_ENV__: JSON.stringify(pickWebEnv(env)) },
    logLevel: 'info',
  };
}
