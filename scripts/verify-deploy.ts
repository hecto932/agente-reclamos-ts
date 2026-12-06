// Comprueba que lo que está DESPLEGADO es lo que dice el repositorio. Uso:
//   npm run verify:deploy -- https://agente-reclamos-ts.vercel.app
//
// 1. Headers de seguridad (los de src/server/security.ts) en una página que existe y en un 404, y la CSP del <meta>.
// 2. El commit que declara el sitio existe en este repositorio.
// 3. Si tu copia está en ese mismo commit: compila el sitio aquí y compara el SHA-256 de cada archivo con producción.
//    Si coinciden, lo que corre en el navegador de un visitante es exactamente este código.
// 4. El sourcemap se puede descargar (el código TypeScript legible) y cuántas grabaciones hay.
//
// No necesita credenciales: solo hace GET a archivos públicos. Termina con código 1 si alguna comprobación falla.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { META_CONTENT_SECURITY_POLICY, SECURITY_HEADERS } from '../src/server/security.js';
import { WEB_ENV_KEYS } from '../src/web/web-env.js';
import { buildVercelOutput } from './build-vercel.js';
import { projectRoot } from './web-build-options.js';

export type CheckStatus = 'ok' | 'falla' | 'omitido';

export interface Check {
  status: CheckStatus;
  name: string;
  detail?: string;
}

type Fetch = typeof fetch;

const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');

/** Headers de seguridad que faltan o difieren en una respuesta. */
export function headerProblems(headers: Headers, expected: Readonly<Record<string, string>> = SECURITY_HEADERS): string[] {
  const problems: string[] = [];
  for (const [name, value] of Object.entries(expected)) {
    const actual = headers.get(name);
    if (actual === null) problems.push(`falta ${name}`);
    else if (actual !== value) problems.push(`${name} distinto: «${actual}»`);
  }
  return problems;
}

/** La CSP del <meta> de una página, o null si no tiene. */
export function metaCspOf(html: string): string | null {
  return html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] ?? null;
}

/** Commit que declara el motor compilado (lo inyecta el build desde VERCEL_GIT_COMMIT_SHA), o null en un build local. */
export function deployedCommitOf(engineSource: string): string | null {
  return engineSource.match(/VERCEL_GIT_COMMIT_SHA"?:\s*"([0-9a-f]{40})"/)?.[1] ?? null;
}

/** Cuántas grabaciones trae el motor compilado (cada una lleva un `recorded_at`). */
export function replayCountOf(engineSource: string): number {
  return engineSource.match(/recorded_at"?:\s*"/g)?.length ?? 0;
}

/** Headers en `/` y en un 404, y la CSP del <meta>. */
export async function checkHeaders(baseUrl: string, fetchImpl: Fetch = fetch): Promise<Check[]> {
  const checks: Check[] = [];
  const pages: [string, string, number][] = [
    ['página principal', '/', 200],
    ['página que no existe (404)', `/no-existe-${Date.now()}`, 404],
  ];
  let html = '';
  for (const [label, path, expectedStatus] of pages) {
    const response = await fetchImpl(`${baseUrl}${path}`, { redirect: 'manual' });
    const problems = headerProblems(response.headers);
    if (response.status !== expectedStatus) problems.unshift(`respondió ${response.status}, se esperaba ${expectedStatus}`);
    checks.push({ status: problems.length ? 'falla' : 'ok', name: `Headers de seguridad en la ${label}`, detail: problems.join('; ') });
    if (path === '/') html = await response.text();
  }
  const metaCsp = metaCspOf(html);
  checks.push({
    status: metaCsp === META_CONTENT_SECURITY_POLICY ? 'ok' : 'falla',
    name: 'CSP del <meta> igual a la del repositorio',
    detail: metaCsp === META_CONTENT_SECURITY_POLICY ? '' : `el sitio tiene: ${metaCsp ?? '(ninguna)'}`,
  });
  return checks;
}

/** Todos los archivos de una carpeta, con rutas relativas y "/" como separador. */
function listFiles(directory: string): string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)).split('\\').join('/'))
    .sort();
}

/** Compara cada archivo compilado aquí con el que sirve el sitio. */
export async function compareFiles(baseUrl: string, staticDir: string, fetchImpl: Fetch = fetch): Promise<Check[]> {
  const different: string[] = [];
  const files = listFiles(staticDir);
  for (const file of files) {
    const response = await fetchImpl(`${baseUrl}/${file}`);
    if (!response.ok) {
      different.push(`${file} (el sitio respondió ${response.status})`);
      continue;
    }
    const remote = new Uint8Array(await response.arrayBuffer());
    if (sha256(remote) !== sha256(readFileSync(join(staticDir, file)))) different.push(`${file} (contenido distinto)`);
  }
  return [
    {
      status: different.length ? 'falla' : 'ok',
      name: `Los ${files.length} archivos del sitio son idénticos a los compilados desde este commit`,
      detail: different.join('; '),
    },
  ];
}

const git = (...args: string[]) => execFileSync('git', args, { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

/** ¿El commit existe en este repositorio? ¿Es el que está en uso, sin cambios locales? */
function localCommitState(commit: string): { exists: boolean; isHead: boolean; clean: boolean } {
  try {
    git('cat-file', '-e', `${commit}^{commit}`);
  } catch {
    return { exists: false, isHead: false, clean: false };
  }
  return { exists: true, isHead: git('rev-parse', 'HEAD') === commit, clean: git('status', '--porcelain') === '' };
}

export async function verifyDeployment(baseUrl: string, fetchImpl: Fetch = fetch): Promise<Check[]> {
  const checks = await checkHeaders(baseUrl, fetchImpl);

  const engineResponse = await fetchImpl(`${baseUrl}/build/engine.js`);
  const engineSource = engineResponse.ok ? await engineResponse.text() : '';
  const commit = deployedCommitOf(engineSource);
  if (!commit) {
    checks.push({ status: 'falla', name: 'El sitio declara de qué commit salió', detail: 'no se encontró VERCEL_GIT_COMMIT_SHA en /build/engine.js' });
    return checks;
  }

  const state = localCommitState(commit);
  checks.push({
    status: state.exists ? 'ok' : 'falla',
    name: `El commit desplegado (${commit.slice(0, 7)}) existe en este repositorio`,
    detail: state.exists ? '' : 'no está en tu copia: haz git fetch, o el sitio no salió de este repositorio',
  });

  if (state.exists && state.isHead && state.clean) {
    const outputDir = mkdtempSync(join(tmpdir(), 'ta-verify-'));
    try {
      // Las mismas variables de la lista blanca que tengas definidas aquí, más el commit que Vercel inyectó.
      const env = { ...Object.fromEntries(WEB_ENV_KEYS.map((name) => [name, process.env[name]])), VERCEL_GIT_COMMIT_SHA: commit };
      const staticDir = await buildVercelOutput({ outputDir, env, silent: true });
      checks.push(...(await compareFiles(baseUrl, staticDir, fetchImpl)));
    } finally {
      rmSync(outputDir, { recursive: true, force: true });
    }
  } else if (state.exists) {
    checks.push({
      status: 'omitido',
      name: 'Comparación archivo por archivo con producción',
      detail: state.isHead
        ? 'tienes cambios sin commit: guárdalos o descártalos y vuelve a correr'
        : `tu copia no está en el commit desplegado: git checkout ${commit.slice(0, 7)} y vuelve a correr (los headers de arriba se compararon con TU copia)`,
    });
  }

  const sourcemap = await fetchImpl(`${baseUrl}/build/engine.js.map`, { method: 'HEAD' });
  checks.push({
    status: sourcemap.ok ? 'ok' : 'falla',
    name: 'El sourcemap se puede descargar (código TypeScript legible en F12 → Fuentes)',
    detail: sourcemap.ok ? '' : `respondió ${sourcemap.status}: revisa en Vercel si hay una protección de sourcemaps activa`,
  });

  const replays = replayCountOf(engineSource);
  checks.push({
    status: replays ? 'ok' : 'falla',
    name: `Grabaciones en el sitio: ${replays}`,
    detail: replays ? '' : 'sin grabaciones, "Ver un ejemplo sin API key" no tiene nada que mostrar (npm run record:replays)',
  });
  return checks;
}

const MARKS: Record<CheckStatus, string> = { ok: '✔', falla: '✘', omitido: '–' };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const baseUrl = process.argv[2]?.replace(/\/+$/, '');
  if (!baseUrl || !/^https?:\/\//.test(baseUrl)) {
    console.error('Uso: npm run verify:deploy -- https://tu-sitio.vercel.app');
    process.exit(2);
  }
  console.log(`\n  Verificando ${baseUrl}\n`);
  const checks = await verifyDeployment(baseUrl);
  for (const check of checks) console.log(`  ${MARKS[check.status]} ${check.name}${check.detail ? `\n      ${check.detail}` : ''}`);
  const failed = checks.filter((check) => check.status === 'falla').length;
  const skipped = checks.filter((check) => check.status === 'omitido').length;
  console.log(`\n  ${checks.length - failed - skipped} correctas, ${failed} con fallas, ${skipped} omitidas\n`);
  process.exit(failed ? 1 : 0);
}
