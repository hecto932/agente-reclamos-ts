// Graba corridas REALES de los casos de prueba para que la UI las reproduzca paso a paso sin API key.
// Uso: npm run record:replays -- [--caso C2] [--node]
// Necesita ANTHROPIC_API_KEY (entorno o .env). Cada caso es una conversación corta: cuesta centavos.
// Escribe src/web/replays/<id>.json y regenera src/web/replays/index.ts; después hay que recompilar el motor.
//
// Por defecto graba EN EL NAVEGADOR REAL: compila el motor, sirve el sitio con su CSP y abre Chromium
// (scripts/cdp-browser.ts). Es el mismo bundle, el mismo SDK y la misma política de seguridad que usa un visitante,
// con el CORS de verdad de api.anthropic.com. Con --node (o sin Chromium) corre el mismo motor en Node.
import { readdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import type Anthropic from '@anthropic-ai/sdk';
import { createAnthropicModel } from '../src/agent/model.js';
import type { AgentEvent } from '../src/agent/events.js';
import { CONFIG } from '../src/config.js';
import { TEST_CASES, type TestCase } from '../src/evaluation/test-cases.js';
import { startLocalServer } from '../src/server/local-server.js';
import { redactApiKeys } from '../src/server/security.js';
import { createEngine } from '../src/web/engine.js';
import type { Replay, ReplaySession } from '../src/web/replays/types.js';
import { findChrome, launchBrowser, type Browser } from './cdp-browser.js';
import { webBuildOptions } from './web-build-options.js';

const REPLAYS_DIR = new URL('../src/web/replays/', import.meta.url);

/** Lo que deja una corrida: la sesión recién abierta, los eventos del bucle y el historial final. */
export interface RecordedRun {
  session: ReplaySession;
  events: AgentEvent[];
  history: Anthropic.Messages.MessageParam[];
}

type RecordedCase = Pick<TestCase, 'id' | 'customer_id' | 'message'>;

/**
 * Corre un caso DENTRO de la página: importa el motor compilado, abre la sesión y envía el mensaje con la key.
 * No usa ningún gancho del código de producción: es lo mismo que hace la UI (public/js/agent.js + main.js).
 * La key viaja por CDP a este Chromium local, de perfil temporal, y de ahí solo a api.anthropic.com.
 */
export async function recordCaseInPage(browser: Browser, testCase: RecordedCase, apiKey: string): Promise<RecordedRun> {
  const json = await browser.evaluate<string>(`(async () => {
    const { createEngine } = await import('/build/engine.js');
    const engine = createEngine();
    const session = engine.createSession({ customer_id: ${JSON.stringify(testCase.customer_id)}, test_case_id: ${JSON.stringify(testCase.id)} });
    const events = [];
    await engine.sendMessage(session.session_id, ${JSON.stringify(testCase.message)}, ${JSON.stringify(apiKey)}, (event) => events.push(event));
    return JSON.stringify({ session, events, history: engine.getHistory(session.session_id) });
  })()`);
  return JSON.parse(json) as RecordedRun;
}

/** Corre un caso con el mismo motor, en Node (sin navegador). */
async function recordCaseInNode(testCase: RecordedCase, apiKey: string): Promise<RecordedRun> {
  // La key del entorno entra como si fuera la del visitante.
  const engine = createEngine({ createModel: (key) => createAnthropicModel(key), replays: [] });
  const session = engine.createSession({ customer_id: testCase.customer_id, test_case_id: testCase.id });
  const events: AgentEvent[] = [];
  await engine.sendMessage(session.session_id, testCase.message, apiKey, (event) => events.push(event));
  return { session, events, history: engine.getHistory(session.session_id) };
}

/** Serializa sin la key, y falla si quedara cualquier rastro de una. */
export function serializeReplay(replay: Replay, apiKey: string): string {
  const json = redactApiKeys(JSON.stringify(replay, null, 2).replaceAll(apiKey, '[key]'));
  if (json.includes('sk-ant-')) throw new Error(`La grabación de ${replay.case_id} contiene algo parecido a una key: no se guarda.`);
  return `${json}\n`;
}

/** index.ts importa todas las grabaciones que existan (también las de corridas anteriores). */
function writeReplayIndex(): string[] {
  const recorded = readdirSync(REPLAYS_DIR)
    .filter((file) => /^C\d+\.json$/.test(file))
    .sort((a, b) => Number(a.slice(1, -5)) - Number(b.slice(1, -5)));
  const identifiers = recorded.map((file) => `replay${file.slice(0, -5)}`);
  writeFileSync(
    new URL('index.ts', REPLAYS_DIR),
    `// Archivo generado por scripts/record-replays.ts (npm run record:replays): no editar a mano.
// Cada import es una corrida real de un caso de prueba; esbuild las mete en public/build/engine.js
// (la CSP no permite fetch al propio sitio, así que no se sirven como JSON aparte).
import type { Replay } from './types.js';
${recorded.map((file, index) => `import ${identifiers[index]} from './${file}' with { type: 'json' };`).join('\n')}

export const REPLAYS: readonly Replay[] = [${identifiers.join(', ')}] as unknown as Replay[];
`,
  );
  return recorded;
}

/** Compila el motor, sirve el sitio y abre Chromium en él. */
async function openSiteInBrowser(chromePath: string): Promise<{ browser: Browser; close: () => Promise<void> }> {
  await build({ ...webBuildOptions(), logLevel: 'silent' });
  const originalLog = console.log;
  console.log = () => {}; // sin el banner del servidor
  const server = startLocalServer(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  console.log = originalLog;
  const siteUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;

  // Sin --disable-web-security: la CSP y el CORS son los que vive un visitante.
  const browser = await launchBrowser(chromePath);
  await browser.send('Page.navigate', { url: siteUrl });
  await browser.waitFor(`document.readyState === 'complete' && location.href === '${siteUrl}'`, 'el sitio cargado');
  return {
    browser,
    close: async () => {
      await browser.close();
      server.close();
    },
  };
}

async function main(): Promise<number> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    console.error('Falta ANTHROPIC_API_KEY. Expórtala o ponla en .env (ver .env.example).');
    return 2;
  }

  const onlyCaseIndex = process.argv.indexOf('--caso');
  const onlyCaseId = onlyCaseIndex >= 0 ? process.argv[onlyCaseIndex + 1]?.toUpperCase() : undefined;
  const selectedCases = onlyCaseId ? TEST_CASES.filter((testCase) => testCase.id === onlyCaseId) : TEST_CASES;
  if (!selectedCases.length) {
    console.error(`No existe el caso ${onlyCaseId}.`);
    return 2;
  }

  const chromePath = process.argv.includes('--node') ? null : findChrome();
  if (!chromePath && !process.argv.includes('--node')) {
    console.error('No se encontró Chromium. Define CHROME_PATH, o usa --node para grabar sin navegador.');
    return 2;
  }
  const site = chromePath ? await openSiteInBrowser(chromePath) : null;
  console.log(`Grabando ${site ? 'en Chromium (el camino del visitante)' : 'en Node'} con ${CONFIG.MODEL}\n`);

  let failures = 0;
  try {
    for (const testCase of selectedCases) {
      process.stdout.write(`${testCase.id} · ${testCase.name}… `);
      const run = site ? await recordCaseInPage(site.browser, testCase, apiKey) : await recordCaseInNode(testCase, apiKey);

      const error = run.events.find((event) => event.type === 'error');
      if (error) {
        failures++;
        console.log(`error: ${error.message}`);
        continue;
      }
      const replay: Replay = { case_id: testCase.id, model: CONFIG.MODEL, recorded_at: new Date().toISOString(), ...run };
      writeFileSync(new URL(`${testCase.id}.json`, REPLAYS_DIR), serializeReplay(replay, apiKey));
      const evaluation = run.events.find((event) => event.type === 'evaluation');
      const passed = evaluation ? (evaluation.evaluation as { passed: boolean }).passed : null;
      console.log(`${run.events.length} eventos · ${passed ? 'aprobado' : 'NO aprobado'}`);
    }
  } finally {
    await site?.close();
  }

  const recorded = writeReplayIndex();
  console.log(`\nGrabaciones en src/web/replays: ${recorded.join(', ') || 'ninguna'}. Recompila el motor (npm run build:web).`);
  return failures ? 1 : 0;
}

// Solo al correrlo como script (la e2e importa recordCaseInPage sin grabar nada).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await main());
}
