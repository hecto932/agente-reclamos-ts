// La grabación de ejemplos en el navegador (scripts/record-replays.ts), con respuestas FALSAS de api.anthropic.com:
// comprueba el mecanismo sin gastar tokens. La corrida real (npm run record:replays) usa el CORS de verdad.
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { findChrome, launchBrowser, type Browser } from '../../scripts/cdp-browser.js';
import { recordCaseInPage, serializeReplay } from '../../scripts/record-replays.js';
import { webBuildOptions } from '../../scripts/web-build-options.js';
import { TEST_CASES_BY_ID } from '../../src/evaluation/test-cases.js';
import { startLocalServer } from '../../src/server/local-server.js';
import type { TimelineModule } from '../support/ui-modules.js';
import { FIXTURE_C2_SCRIPT } from '../support/replay-fixture.js';

const chromePath = findChrome();
const skip = chromePath ? false : 'no se encontró Chromium (define CHROME_PATH)';

const RECORDING_API_KEY = 'sk-ant-api03-keyDeQuienGraba_1234567890';
const ANTHROPIC_ORIGIN = 'https://api.anthropic.com';

let server: Server;
let browser: Browser;
const anthropicRequests: { url: string; method: string; authorization?: string }[] = [];
const otherOrigins: string[] = [];

before(async () => {
  if (skip) return;
  await build({ ...webBuildOptions(), logLevel: 'silent' });
  const originalLog = console.log;
  console.log = () => {};
  server = startLocalServer(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  console.log = originalLog;
  const siteUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // --disable-web-security solo porque la respuesta falsa no pasa por el preflight real; la CSP sigue activa.
  browser = await launchBrowser(chromePath!, ['--disable-web-security']);
  let nextResponse = 0;
  browser.onEvent((method, params) => {
    if (method === 'Network.requestWillBeSent') {
      const origin = new URL(params.request.url).origin;
      if (origin !== siteUrl && origin !== ANTHROPIC_ORIGIN) otherOrigins.push(params.request.url);
    }
    if (method !== 'Fetch.requestPaused') return;
    const { requestId, request } = params;
    const headers = request.headers as Record<string, string>;
    anthropicRequests.push({ url: request.url, method: request.method, authorization: Object.entries(headers).find(([name]) => name.toLowerCase() === 'authorization')?.[1] });
    const body = request.method === 'OPTIONS' ? '' : JSON.stringify(FIXTURE_C2_SCRIPT[Math.min(nextResponse++, FIXTURE_C2_SCRIPT.length - 1)]);
    void browser.send('Fetch.fulfillRequest', {
      requestId,
      responseCode: request.method === 'OPTIONS' ? 204 : 200,
      responseHeaders: [
        { name: 'content-type', value: 'application/json' },
        { name: 'access-control-allow-origin', value: '*' },
        { name: 'access-control-allow-headers', value: '*' },
      ],
      body: Buffer.from(body).toString('base64'),
    });
  });
  await browser.send('Fetch.enable', { patterns: [{ urlPattern: `${ANTHROPIC_ORIGIN}/*` }] });
  await browser.send('Page.navigate', { url: `${siteUrl}/` });
  await browser.waitFor(`document.readyState === 'complete' && location.origin === '${siteUrl}'`, 'el sitio cargado');
});

after(async () => {
  if (skip) return;
  await browser?.close();
  server?.close();
});

test('graba el caso C2 dentro de la página: eventos, historial y evaluación, y la key no queda en la grabación', { skip }, async () => {
  const testCase = TEST_CASES_BY_ID.get('C2')!;
  const run = await recordCaseInPage(browser, testCase, RECORDING_API_KEY);

  assert.equal(run.session.customer.cliente_id, testCase.customer_id);
  assert.equal(run.session.test_case_id, 'C2');
  assert.match(run.session.system_prompt, /Tienda Andina/);
  assert.deepEqual(
    [...new Set(run.events.map((event) => event.type))].sort(),
    ['answer', 'evaluation', 'iteration_start', 'model_response', 'state', 'tool_result', 'turn_start'],
  );
  const evaluation = run.events.find((event) => event.type === 'evaluation');
  assert.equal(evaluation?.type === 'evaluation' && (evaluation.evaluation as { passed: boolean }).passed, true);
  assert.equal(run.history.length, 6, 'cliente, 2 vueltas con herramientas y sus resultados, y la respuesta');

  // La UI puede reproducirla: arma una línea de tiempo que termina en la respuesta y la evaluación.
  const timelinePath: string = '../../public/js/timeline.js';
  const { timelineFromEvents } = (await import(timelinePath)) as TimelineModule;
  const kinds = timelineFromEvents(run.events).steps.map((step) => step.kind);
  assert.deepEqual(kinds.slice(-2), ['answer', 'evaluation']);

  const serialized = serializeReplay({ case_id: 'C2', model: 'guion', recorded_at: '2026-12-05T00:00:00.000Z', ...run }, RECORDING_API_KEY);
  assert.ok(!serialized.includes('sk-ant-'), 'la grabación no contiene la key');
});

test('la key de quien graba viajó solo a api.anthropic.com/v1/messages', { skip }, () => {
  const posts = anthropicRequests.filter((request) => request.method === 'POST');
  assert.equal(posts.length, 3, 'las 3 vueltas del guion de C2');
  for (const request of posts) {
    assert.equal(request.url, `${ANTHROPIC_ORIGIN}/v1/messages`);
    assert.equal(request.authorization, `Bearer ${RECORDING_API_KEY}`);
  }
  assert.deepEqual(otherOrigins, [], 'ninguna petición a otro origen');
  assert.deepEqual(browser.errors, []);
});
