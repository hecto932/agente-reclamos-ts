// scripts/verify-deploy.ts: comprueba que el sitio desplegado es lo que dice el repositorio.
// Aquí se prueba contra el servidor local y contra un build real en una carpeta temporal (sin tocar la red).
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { buildVercelOutput } from '../../scripts/build-vercel.js';
import { checkHeaders, compareFiles, deployedCommitOf, headerProblems, metaCspOf, replayCountOf } from '../../scripts/verify-deploy.js';
import { webBuildOptions } from '../../scripts/web-build-options.js';
import { startLocalServer } from '../../src/server/local-server.js';
import { META_CONTENT_SECURITY_POLICY, SECURITY_HEADERS } from '../../src/server/security.js';
import { replayFixturePlugin } from '../support/replay-fixture.js';

const COMMIT = '0123456789abcdef0123456789abcdef01234567';

let site: Server;
let bareSite: Server;
let workDir: string;
let staticDir: string;
const urlOf = (server: Server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

before(async () => {
  const originalLog = console.log;
  console.log = () => {};
  site = startLocalServer(0);
  await new Promise<void>((resolve) => site.once('listening', resolve));
  console.log = originalLog;

  // Un hosting mal configurado: entrega la página sin ningún header de seguridad.
  bareSite = createServer((_request, response) => response.end('<html></html>'));
  await new Promise<void>((resolve) => bareSite.listen(0, '127.0.0.1', resolve));

  workDir = mkdtempSync(join(tmpdir(), 'ta-verify-test-'));
  staticDir = await buildVercelOutput({ outputDir: join(workDir, 'output'), env: { VERCEL_GIT_COMMIT_SHA: COMMIT }, silent: true });
});

after(() => {
  site.close();
  bareSite.close();
  rmSync(workDir, { recursive: true, force: true });
});

/** fetch falso que sirve los archivos de una carpeta, como lo haría el hosting. */
const fetchFrom = (directory: string) =>
  (async (input: string | URL | Request) => {
    const path = new URL(String(input)).pathname;
    try {
      return new Response(readFileSync(join(directory, path)));
    } catch {
      return new Response('no encontrado', { status: 404 });
    }
  }) as typeof fetch;

test('headerProblems lista lo que falta y lo que difiere', () => {
  assert.deepEqual(headerProblems(new Headers(SECURITY_HEADERS)), []);
  const headers = new Headers(SECURITY_HEADERS);
  headers.delete('X-Frame-Options');
  headers.set('Referrer-Policy', 'origin');
  assert.deepEqual(headerProblems(headers), ['Referrer-Policy distinto: «origin»', 'falta X-Frame-Options']);
});

test('el servidor local pasa las comprobaciones de headers y de la CSP del <meta>', async () => {
  const checks = await checkHeaders(urlOf(site));
  assert.deepEqual(checks.map((check) => check.status), ['ok', 'ok', 'ok'], JSON.stringify(checks));
});

test('un hosting sin headers falla en las tres comprobaciones y dice qué falta', async () => {
  const checks = await checkHeaders(urlOf(bareSite));
  assert.deepEqual(checks.map((check) => check.status), ['falla', 'falla', 'falla']);
  assert.match(String(checks[0].detail), /falta Content-Security-Policy/);
  assert.match(String(checks[1].detail), /respondió 200, se esperaba 404/);
  assert.match(String(checks[2].detail), /\(ninguna\)/);
});

test('metaCspOf lee la CSP de public/index.html', () => {
  const html = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');
  assert.equal(metaCspOf(html), META_CONTENT_SECURITY_POLICY);
  assert.equal(metaCspOf('<html></html>'), null);
});

test('deployedCommitOf encuentra el commit en el motor compilado y minificado de verdad', () => {
  const engine = readFileSync(join(staticDir, 'build/engine.js'), 'utf8');
  assert.equal(deployedCommitOf(engine), COMMIT);
  assert.equal(deployedCommitOf('const x = 1;'), null, 'un build local no declara commit');
});

test('replayCountOf cuenta las grabaciones del motor compilado', async () => {
  assert.equal(replayCountOf('const x = 1;'), 0);
  const outfile = join(workDir, 'engine-with-replay.js');
  await build({ ...webBuildOptions(outfile), logLevel: 'silent', plugins: [replayFixturePlugin] });
  assert.equal(replayCountOf(readFileSync(outfile, 'utf8')), 1);
});

test('compareFiles: un sitio idéntico al build pasa; un archivo cambiado o faltante se nombra', async () => {
  const [identical] = await compareFiles('https://sitio.example', staticDir, fetchFrom(staticDir));
  assert.equal(identical.status, 'ok', identical.detail);
  assert.match(identical.name, /^Los \d+ archivos/);

  // "Producción" con un byte de más en un script y sin el sourcemap.
  const tampered = await buildVercelOutput({ outputDir: join(workDir, 'tampered'), env: { VERCEL_GIT_COMMIT_SHA: COMMIT }, silent: true });
  writeFileSync(join(tampered, 'js/byok.js'), `${readFileSync(join(tampered, 'js/byok.js'), 'utf8')}\nfetch('https://otro.example')`);
  rmSync(join(tampered, 'build/engine.js.map'));
  const [different] = await compareFiles('https://sitio.example', staticDir, fetchFrom(tampered));
  assert.equal(different.status, 'falla');
  assert.match(String(different.detail), /js\/byok\.js \(contenido distinto\)/);
  assert.match(String(different.detail), /build\/engine\.js\.map \(el sitio respondió 404\)/);
  assert.equal(different.detail?.split(';').length, 2, 'solo los dos archivos alterados');
});
