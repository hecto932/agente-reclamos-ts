// Cliente mínimo de Chromium por CDP (Chrome DevTools Protocol), sin dependencias: usa el WebSocket global de Node
// y un Chromium ya instalado. Lo comparten las pruebas e2e (test/e2e) y la grabación de ejemplos (scripts/record-replays.ts).
// Ruta propia con CHROME_PATH; si no, se busca en la caché de Playwright (~/.cache/ms-playwright).
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

export function findChrome(): string | null {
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

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Espera (del lado de Node) a que una condición se cumpla. */
export async function waitUntil(condition: () => boolean, description: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return;
    await sleep(25);
  }
  throw new Error(`Tiempo agotado esperando: ${description}`);
}

/** Respuesta de un comando CDP (solo los campos que se usan). */
export interface CdpResult {
  result?: { value?: unknown };
  exceptionDetails?: unknown;
  [field: string]: unknown;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CdpEventListener = (method: string, params: any) => void;

export interface EvaluateOptions {
  /** La expresión corre como si la hubiera disparado un clic (hace falta para window.open). */
  userGesture?: boolean;
}

export interface Browser {
  /** Manda un comando CDP a la página. */
  send(method: string, params?: object): Promise<CdpResult>;
  /** Evalúa una expresión en la página y devuelve su valor (JSON). Espera las promesas. */
  evaluate<T>(expression: string, options?: EvaluateOptions): Promise<T>;
  /** Espera a que la expresión sea verdadera en la página (sin sleeps fijos). */
  waitFor(expression: string, description: string, timeoutMs?: number): Promise<void>;
  /** Recibe todos los eventos CDP de la página (Network.*, Fetch.*, Runtime.*…). */
  onEvent(listener: CdpEventListener): void;
  /** Errores que registró la página: excepciones, console.error y avisos del navegador (incluida la CSP). */
  readonly errors: string[];
  close(): Promise<void>;
}

/** Cuánto se espera a que Chromium abra el puerto de depuración (el primer arranque en un runner de CI es lento). */
const STARTUP_TIMEOUT_MS = 30_000;

/**
 * Espera el puerto de depuración por dos vías, la que llegue primero:
 *   - lo que Chromium escribe en stderr ("DevTools listening on ws://127.0.0.1:PUERTO/…");
 *   - el archivo DevToolsActivePort del perfil.
 * El archivo solo no basta: un Chrome confinado (snap, AppArmor) tiene su propio /tmp y el archivo no se ve desde fuera.
 * Si Chromium termina antes o se agota el tiempo, el error trae lo último que dijo por stderr.
 */
async function waitForDevToolsPort(chrome: ChildProcess, profileDir: string, announcedPort: () => number | null, stderrTail: () => string): Promise<number> {
  const portFile = join(profileDir, 'DevToolsActivePort');
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const announced = announcedPort();
    if (announced) return announced;
    if (existsSync(portFile)) {
      const [port] = readFileSync(portFile, 'utf8').split('\n');
      if (port) return Number(port);
    }
    if (chrome.exitCode !== null || chrome.pid === undefined) {
      await sleep(50); // deja llegar el motivo (stderr o el error de spawn)
      throw new Error(`Chromium no arrancó (código ${chrome.exitCode}).\n${stderrTail()}`);
    }
    await sleep(50);
  }
  throw new Error(`Chromium no abrió el puerto de depuración en ${STARTUP_TIMEOUT_MS / 1000} s.\n${stderrTail()}`);
}

/**
 * Abre Chromium headless con un perfil temporal (se borra al cerrar) y se conecta a su página.
 * `extraFlags`: p. ej. `--disable-web-security` cuando la prueba responde en lugar de un servidor ajeno.
 */
export async function launchBrowser(chromePath: string, extraFlags: string[] = []): Promise<Browser> {
  const profileDir = mkdtempSync(join(tmpdir(), 'ta-chromium-'));
  const flags = ['--headless', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`, ...extraFlags];
  const chrome = spawn(chromePath, [...flags, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  let announcedPort: number | null = null;
  chrome.stderr!.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
    announcedPort ??= Number(/DevTools listening on ws:\/\/[^/]*:(\d+)\//.exec(stderr)?.[1]) || null;
    stderr = stderr.slice(-4000); // solo el final: basta para explicar un arranque fallido
  });
  chrome.once('error', (error) => (stderr += `\n${error.message}`));

  let devToolsPort: number;
  try {
    devToolsPort = await waitForDevToolsPort(chrome, profileDir, () => announcedPort, () => stderr.trim());
  } catch (error) {
    // Sin esto, un Chromium que no arrancó bien queda vivo y el proceso de pruebas no termina nunca.
    chrome.kill('SIGKILL');
    rmSync(profileDir, { recursive: true, force: true });
    throw error;
  }
  const targets = (await (await fetch(`http://127.0.0.1:${devToolsPort}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const socket = new WebSocket(targets.find((target) => target.type === 'page')!.webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener('open', resolve));

  const pendingCommands = new Map<number, (result: CdpResult) => void>();
  const listeners: CdpEventListener[] = [];
  const errors: string[] = [];
  let lastCommandId = 0;

  socket.addEventListener('message', (message) => {
    const data = JSON.parse(String(message.data));
    if (data.id) {
      pendingCommands.get(data.id)?.(data.result ?? {});
      pendingCommands.delete(data.id);
      return;
    }
    if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description ?? data.params.exceptionDetails.text);
    if (data.method === 'Runtime.consoleAPICalled' && data.params.type === 'error') errors.push(JSON.stringify(data.params.args));
    if (data.method === 'Log.entryAdded' && data.params.entry.level === 'error') errors.push(data.params.entry.text);
    for (const listener of listeners) listener(data.method, data.params);
  });

  const send = (method: string, params: object = {}) =>
    new Promise<CdpResult>((resolve) => {
      const id = ++lastCommandId;
      pendingCommands.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });

  async function evaluate<T>(expression: string, options: EvaluateOptions = {}): Promise<T> {
    const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: options.userGesture ?? false });
    if (response.exceptionDetails) throw new Error(`Error en la página: ${JSON.stringify(response.exceptionDetails)}`);
    return response.result?.value as T;
  }

  async function waitFor(expression: string, description: string, timeoutMs = 15_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await evaluate<boolean>(`Boolean(${expression})`)) return;
      await sleep(50);
    }
    throw new Error(`Tiempo agotado esperando: ${description}`);
  }

  async function close() {
    socket.close();
    if (chrome.exitCode === null) {
      const exited = new Promise((resolve) => chrome.once('exit', resolve));
      chrome.kill();
      await exited;
    }
    rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }

  await send('Runtime.enable');
  await send('Log.enable');
  await send('Network.enable');
  await send('Page.enable');
  return { send, evaluate, waitFor, onEvent: (listener) => listeners.push(listener), errors, close };
}
