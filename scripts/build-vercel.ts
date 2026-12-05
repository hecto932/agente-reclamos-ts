// Genera el despliegue para Vercel con la Build Output API v3 (https://vercel.com/docs/build-output-api/v3).
// - .vercel/output/static/            ← copia de public/ (UI sin build)
// - .vercel/output/functions/api.func ← src/vercel.ts empaquetado con esbuild (una sola función para /api/*)
// - .vercel/output/config.json        ← rutas y headers de seguridad
// Se empaqueta con esbuild porque el proyecto usa TypeScript 7 (nativo), que no expone la API de JS
// que usa el compilador de funciones de Vercel. Se ejecuta con tsx para importar los headers desde src/.
import { build } from 'esbuild';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { SECURITY_HEADERS } from '../src/server/security.js';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const outputDir = `${projectRoot}.vercel/output`;
const functionDir = `${outputDir}/functions/api.func`;

const writeJson = (path: string, value: unknown) => writeFile(path, JSON.stringify(value, null, 2));

await rm(outputDir, { recursive: true, force: true });
await mkdir(functionDir, { recursive: true });

// 1. Archivos estáticos.
await cp(`${projectRoot}public`, `${outputDir}/static`, { recursive: true });

// 2. Función de la API.
await build({
  entryPoints: [`${projectRoot}src/vercel.ts`],
  outfile: `${functionDir}/index.mjs`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  legalComments: 'none',
  // Algunas dependencias usan require(): en un bundle ESM hace falta crearlo.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
});

await writeJson(`${functionDir}/.vc-config.json`, {
  runtime: 'nodejs22.x',
  handler: 'index.mjs',
  launcherType: 'Nodejs',
  shouldAddHelpers: false,
  supportsResponseStreaming: true,
  maxDuration: 300,
});

// 3. Rutas: primero los archivos estáticos; todo /api/* va a la función con la ruta original en ?__path.
await writeJson(`${outputDir}/config.json`, {
  version: 3,
  routes: [
    { src: '^/(?!api(?:/|$)).*$', headers: SECURITY_HEADERS, continue: true },
    { handle: 'filesystem' },
    { src: '^/api(/.*)?$', dest: '/api?__path=$1' },
  ],
});

console.log('Build Output listo en .vercel/output');
