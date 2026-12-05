// Prueba de punta a punta de la UI: servidor local con modelo FALSO (guion del caso C2) + Chromium headless por CDP.
// No agrega dependencias: usa el WebSocket global de Node y un Chromium ya instalado.
// Se salta si no hay navegador. Ruta propia con CHROME_PATH; si no, se busca en la caché de Playwright.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { ModelFactory } from '../../src/agent/model.js';
import { startLocalServer } from '../../src/server/local-server.js';
import { MemorySessionStore } from '../../src/server/session-store.js';
import { fakeResponse } from '../support/fake-model.js';

function findChrome(): string | null {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const playwrightCache = join(homedir(), '.cache', 'ms-playwright');
  if (!existsSync(playwrightCache)) return null;
  const candidates = readdirSync(playwrightCache).flatMap((folder) => [
    join(playwrightCache, folder, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
    join(playwrightCache, folder, 'chrome-linux64', 'chrome'),
    join(playwrightCache, folder, 'chrome-linux', 'chrome'),
  ]);
  return candidates.find((path) => existsSync(path)) ?? null;
}

const chromePath = findChrome();
const skip = chromePath ? false : 'no se encontró Chromium (define CHROME_PATH)';

// ---------- servidor con el guion de C2 ----------

const c2Script = () => [
  fakeResponse([{ tool: 'consultar_pedido', input: { numero_pedido: 'TA-1002' } }, { tool: 'buscar_politica', input: { tema: 'daños' } }]),
  fakeResponse([{ tool: 'proponer_compensacion', input: { tipo: 'reembolso', monto: 289_900, motivo: 'Licuadora dañada' } }]),
  fakeResponse([{ text: 'Lo siento, **Valentina**. Propuse un reembolso:\n- queda pendiente de revisión' }]),
];
const createModel: ModelFactory = () => {
  const responses = c2Script();
  let call = 0;
  return { keySource: 'server', createMessage: async () => responses[Math.min(call++, responses.length - 1)] };
};

// ---------- cliente CDP mínimo ----------

let server: Server;
let chrome: ChildProcess;
let profileDir: string;
let socket: WebSocket;
let baseUrl: string;
let originalApiKey: string | undefined;
const browserErrors: string[] = [];
const pendingCommands = new Map<number, (result: { result?: { value?: unknown }; exceptionDetails?: unknown }) => void>();
let lastCommandId = 0;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function send(method: string, params: object = {}) {
  return new Promise<{ result?: { value?: unknown }; exceptionDetails?: unknown }>((resolve) => {
    const id = ++lastCommandId;
    pendingCommands.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });
}

/** Evalúa una expresión en la página y devuelve su valor (JSON). */
async function evaluate<T>(expression: string): Promise<T> {
  const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (response.exceptionDetails) throw new Error(`Error en la página: ${JSON.stringify(response.exceptionDetails)}`);
  return response.result?.value as T;
}

/** Espera a que la expresión sea verdadera (sin sleeps fijos). */
async function waitFor(expression: string, description: string, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate<boolean>(`Boolean(${expression})`)) return;
    await sleep(50);
  }
  assert.fail(`Tiempo agotado esperando: ${description}`);
}

async function waitForDevToolsPort(): Promise<number> {
  const portFile = join(profileDir, 'DevToolsActivePort');
  for (let attempt = 0; attempt < 100; attempt++) {
    if (existsSync(portFile)) {
      const [port] = readFileSync(portFile, 'utf8').split('\n');
      if (port) return Number(port);
    }
    await sleep(100);
  }
  throw new Error('Chromium no abrió el puerto de depuración');
}

before(async () => {
  if (skip) return;
  // El servidor local decide si hay key de servidor mirando el entorno; el modelo es falso y nunca la usa.
  originalApiKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'sk-ant-falsa-solo-para-la-prueba-e2e';
  const originalLog = console.log;
  console.log = () => {}; // el banner de arranque no aporta a la prueba
  server = startLocalServer(createModel, new MemorySessionStore(), 0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  console.log = originalLog;
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;

  profileDir = mkdtempSync(join(tmpdir(), 'ta-e2e-'));
  chrome = spawn(chromePath!, ['--headless', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`, 'about:blank'], {
    stdio: 'ignore',
  });
  const devToolsPort = await waitForDevToolsPort();
  const targets = (await (await fetch(`http://127.0.0.1:${devToolsPort}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
  socket = new WebSocket(targets.find((target) => target.type === 'page')!.webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener('open', resolve));

  socket.addEventListener('message', (message) => {
    const data = JSON.parse(String(message.data));
    if (data.id) pendingCommands.get(data.id)?.(data.result ?? {});
    if (data.method === 'Runtime.exceptionThrown') browserErrors.push(data.params.exceptionDetails.exception?.description ?? data.params.exceptionDetails.text);
    if (data.method === 'Runtime.consoleAPICalled' && data.params.type === 'error') browserErrors.push(JSON.stringify(data.params.args));
    if (data.method === 'Log.entryAdded' && data.params.entry.level === 'error') browserErrors.push(data.params.entry.text);
  });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: `${baseUrl}/` });
});

after(async () => {
  if (skip) return;
  socket?.close();
  if (chrome && chrome.exitCode === null) {
    const exited = new Promise((resolve) => chrome.once('exit', resolve));
    chrome.kill();
    await exited;
  }
  server?.close();
  rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  if (originalApiKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = originalApiKey;
});

test('la UI carga la configuración, los clientes, los casos y los datos simulados', { skip }, async () => {
  await waitFor(`document.querySelectorAll('#test-case-list .case-card').length === 8`, 'la lista de casos');
  const loaded = await evaluate<Record<string, unknown>>(`({
    chips: document.querySelector('#config-chips').textContent,
    customers: document.querySelectorAll('#customer-select option').length,
    maxIterationsLimit: document.querySelector('#max-iterations-input').max,
    permissionBadges: [...document.querySelectorAll('#mock-data .badge.permission')].map((badge) => badge.textContent),
  })`);
  assert.equal(loaded.customers, 3);
  assert.equal(loaded.maxIterationsLimit, '20');
  assert.match(String(loaded.chips), /claude-/);
  assert.ok((loaded.permissionBadges as string[]).includes('aprobación humana'));
});

test('el caso C2 completo: flujo, registro, cola, memoria, medidores y evaluación aprobada', { skip }, async () => {
  await evaluate(`document.querySelector('[data-test-case="C2"]').click()`);
  await waitFor(`document.querySelector('#message-input').value.includes('TA-1002')`, 'el mensaje del caso en el compositor');
  await evaluate(`document.querySelector('#send-button').click()`);
  await waitFor(`document.querySelector('#flow .evaluation')`, 'la evaluación del caso');

  const turn = await evaluate<Record<string, unknown>>(`({
    chatRoles: [...document.querySelectorAll('#messages .message')].map((message) => message.classList[1]),
    agentHtml: document.querySelector('#messages .message.agent:last-child')?.innerHTML ?? '',
    iterations: document.querySelectorAll('#flow .iteration').length,
    executedTools: [...document.querySelectorAll('#flow .step.execute .tool-name')].map((name) => name.textContent),
    evaluationTitle: document.querySelector('#flow .evaluation h3')?.textContent,
    logRows: document.querySelectorAll('#log-rows tr').length,
    logCount: document.querySelector('#log-count').textContent,
    queueCount: document.querySelector('#queue-count').textContent,
    queueTitle: document.querySelector('#queue .card .card-title')?.textContent,
    memory: [...document.querySelectorAll('#memory .chip-list')].map((list) => list.textContent).join(' '),
    iterationMeter: document.querySelector('#iteration-meter-text').textContent,
    caseResult: document.querySelector('[data-test-case="C2"] .case-result')?.className,
  })`);

  assert.deepEqual(turn.chatRoles, ['system', 'customer', 'agent'], 'aviso de sesión nueva, mensaje del cliente y respuesta');
  assert.match(String(turn.agentHtml), /<strong>Valentina<\/strong>/, 'la respuesta se muestra con markdown');
  assert.equal(turn.iterations, 3);
  assert.deepEqual(turn.executedTools, ['consultar_pedido', 'buscar_politica', 'proponer_compensacion']);
  assert.match(String(turn.evaluationTitle), /APROBADO/);
  assert.equal(turn.logRows, 3);
  assert.equal(turn.logCount, '3');
  assert.equal(turn.queueCount, '1');
  assert.match(String(turn.queueTitle), /P-0001/);
  assert.match(String(turn.memory), /TA-1002/);
  assert.match(String(turn.iterationMeter), /^3 \/ /);
  assert.match(String(turn.caseResult), /passed/);
});

test('un segundo mensaje agrega filas al registro sin recrear la tabla y el historial se carga', { skip }, async () => {
  await evaluate(`window.__logBody = document.querySelector('#log-rows');
    document.querySelector('#message-input').value = 'gracias';
    document.querySelector('#send-button').click()`);
  await waitFor(`document.querySelectorAll('#messages .message.agent').length === 2`, 'la segunda respuesta');
  assert.equal(await evaluate(`window.__logBody === document.querySelector('#log-rows')`), true);

  await evaluate(`document.querySelector('#load-history-button').click()`);
  await waitFor(`document.querySelector('#history pre')`, 'el historial');
  const history = await evaluate<string>(`document.querySelector('#history pre').textContent`);
  assert.match(history, /gracias/);
});

test('la página no registró errores en la consola (incluida la CSP)', { skip }, () => {
  assert.deepEqual(browserErrors, []);
});
