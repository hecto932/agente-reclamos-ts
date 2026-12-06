// Genera el despliegue para Vercel con la Build Output API v3 (https://vercel.com/docs/build-output-api/v3).
// Es un sitio 100 % estático: no hay funciones ni API propia. El agente corre en el navegador
// y la API key del visitante va directo a api.anthropic.com.
// - <salida>/static/                 ← copia de public/ (UI sin build)
// - <salida>/static/build/engine.js  ← src/web/engine.ts empaquetado con esbuild
// - <salida>/config.json             ← headers de seguridad (CSP) en todas las rutas
// `npm run build:vercel` corre antes el typecheck y las pruebas: si fallan, no hay despliegue.
import { build } from 'esbuild';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { SECURITY_HEADERS } from '../src/server/security.js';
import { projectRoot, webBuildOptions } from './web-build-options.js';

export const DEFAULT_OUTPUT_DIR = `${projectRoot}.vercel/output`;

export interface VercelBuildOptions {
  /** Dónde escribir el Build Output. scripts/verify-deploy.ts usa una carpeta temporal. */
  outputDir?: string;
  /** Entorno del que salen las variables de la lista blanca (src/web/web-env.ts). */
  env?: Record<string, string | undefined>;
  /** Sin el resumen de esbuild en la consola. */
  silent?: boolean;
}

/** Compila el sitio. Devuelve la carpeta con los archivos estáticos. */
export async function buildVercelOutput({ outputDir = DEFAULT_OUTPUT_DIR, env = process.env, silent = false }: VercelBuildOptions = {}): Promise<string> {
  const staticDir = `${outputDir}/static`;
  await rm(outputDir, { recursive: true, force: true });
  await mkdir(staticDir, { recursive: true });

  // 1. Archivos estáticos (sin public/build/, que puede tener un build local viejo).
  await cp(`${projectRoot}public`, staticDir, { recursive: true, filter: (source) => !source.includes(`${projectRoot}public/build`) });

  // 2. Motor del agente para el navegador.
  await build({ ...webBuildOptions(`${staticDir}/build/engine.js`, env), ...(silent ? { logLevel: 'silent' as const } : {}) });

  // 3. Headers de seguridad en todas las rutas.
  await writeFile(
    `${outputDir}/config.json`,
    JSON.stringify({ version: 3, routes: [{ src: '^/.*$', headers: SECURITY_HEADERS, continue: true }, { handle: 'filesystem' }] }, null, 2),
  );
  return staticDir;
}

// Solo al correrlo como script (verify-deploy.ts lo importa sin compilar nada).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildVercelOutput();
  console.log('Build Output listo en .vercel/output (sitio estático, sin funciones)');
}
