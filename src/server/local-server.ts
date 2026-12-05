// Servidor HTTP local: la API más los archivos de public/. En Vercel, public/ lo sirve la plataforma.
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ModelFactory } from '../agent/model.js';
import { CONFIG, getAuthConfig } from '../config.js';
import { createApiHandler } from './api.js';
import { findConfigProblems } from './config-check.js';
import { sendJson } from './http.js';
import { SECURITY_HEADERS } from './security.js';
import { createSessionStore, type SessionStore } from './session-store.js';

const PUBLIC_DIR = fileURLToPath(new URL('../../public/', import.meta.url));

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const isApiPath = (pathname: string) => pathname === '/api' || pathname.startsWith('/api/');

export function startLocalServer(createModel: ModelFactory, store: SessionStore = createSessionStore(), port = CONFIG.PORT): Server {
  const handleApi = createApiHandler({ createModel, store });

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (isApiPath(url.pathname)) return handleApi(request, response);

    // ---------- Archivos estáticos ----------
    const filePath = normalize(join(PUBLIC_DIR, url.pathname === '/' ? 'index.html' : url.pathname));
    if (!filePath.startsWith(PUBLIC_DIR)) return sendJson(response, 403, { error: 'prohibido' });
    try {
      const content = await readFile(filePath);
      response.writeHead(200, { 'content-type': CONTENT_TYPES[extname(filePath)] ?? 'application/octet-stream', ...SECURITY_HEADERS });
      response.end(content);
    } catch {
      sendJson(response, 404, { error: 'no encontrado' });
    }
  });

  server.listen(port, () => printStartupBanner(port, store));
  return server;
}

function printStartupBanner(port: number, store: SessionStore) {
  const auth = getAuthConfig();
  const storage = store.kind === 'redis' ? 'Upstash Redis' : 'memoria del proceso';
  const access = auth.accessCode ? `con bearer token (${auth.ttlMinutes} min)` : 'abierto';
  console.log(`\n  Agente de reclamos · Tienda Andina`);
  console.log(`  UI:      http://localhost:${port}`);
  console.log(`  Modelo:  ${CONFIG.MODEL} · tope ${CONFIG.MAX_ITERATIONS} vueltas · presupuesto ${CONFIG.TOKEN_BUDGET} tokens`);
  console.log(`  Estado:  ${storage} · acceso ${access}`);
  if (!process.env.ANTHROPIC_API_KEY) {
    console.log('  ⚠  Falta ANTHROPIC_API_KEY: la UI abre, pero solo responderá con la API key de cada usuario.');
  }
  const problems = findConfigProblems({ auth, storeKind: store.kind, isDeployed: Boolean(process.env.VERCEL) });
  for (const problem of problems) console.log(`  ⚠  ${problem}`);
  if (problems.length > 0) console.log('     La API responderá 500 (server_misconfigured) hasta que se corrija.');
  console.log('');
}
