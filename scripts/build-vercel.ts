// Genera el despliegue para Vercel con la Build Output API v3 (https://vercel.com/docs/build-output-api/v3).
// Es un sitio 100 % estático: no hay funciones ni API propia. El agente corre en el navegador
// y la API key del visitante va directo a api.anthropic.com.
// - .vercel/output/static/                 ← copia de public/ (UI sin build)
// - .vercel/output/static/build/engine.js  ← src/web/engine.ts empaquetado con esbuild
// - .vercel/output/config.json             ← headers de seguridad (CSP) en todas las rutas
import { build } from 'esbuild';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { SECURITY_HEADERS } from '../src/server/security.js';
import { projectRoot, webBuildOptions } from './web-build-options.js';

const outputDir = `${projectRoot}.vercel/output`;
const staticDir = `${outputDir}/static`;

await rm(outputDir, { recursive: true, force: true });
await mkdir(staticDir, { recursive: true });

// 1. Archivos estáticos (sin public/build/, que puede tener un build local viejo).
await cp(`${projectRoot}public`, staticDir, { recursive: true, filter: (source) => !source.includes(`${projectRoot}public/build`) });

// 2. Motor del agente para el navegador.
await build(webBuildOptions(`${staticDir}/build/engine.js`));

// 3. Headers de seguridad en todas las rutas.
await writeFile(
  `${outputDir}/config.json`,
  JSON.stringify({ version: 3, routes: [{ src: '^/.*$', headers: SECURITY_HEADERS, continue: true }, { handle: 'filesystem' }] }, null, 2),
);

console.log('Build Output listo en .vercel/output (sitio estático, sin funciones)');
