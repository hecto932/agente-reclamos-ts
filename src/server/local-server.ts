// Servidor HTTP local: solo sirve public/ con los headers de seguridad. No hay API:
// el agente corre en el navegador y la API key del visitante va directo a api.anthropic.com.
// En Vercel, los mismos archivos los sirve la plataforma (scripts/build-vercel.ts).
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../config.js';
import { SECURITY_HEADERS } from './security.js';

const PUBLIC_DIR = fileURLToPath(new URL('../../public/', import.meta.url));
const ENGINE_FILE = join(PUBLIC_DIR, 'build', 'engine.js');

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.map': 'application/json; charset=utf-8',
};

function sendText(response: ServerResponse, status: number, text: string) {
  response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
  response.end(text);
}

export function startLocalServer(port = CONFIG.PORT, host = CONFIG.HOST): Server {
  const server = createServer(async (request, response) => {
    // Sitio estático: solo se leen archivos.
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { 'content-type': 'text/plain; charset=utf-8', allow: 'GET, HEAD', ...SECURITY_HEADERS });
      return response.end('método no permitido');
    }
    // La ruta se toma tal cual llega, sin pasarla por `new URL` (que leería "//x" como otro host y resolvería los "../").
    const requestPath = (request.url ?? '/').split(/[?#]/)[0];
    let filePath: string;
    try {
      filePath = normalize(join(PUBLIC_DIR, decodeURIComponent(requestPath === '/' ? '/index.html' : requestPath)));
    } catch {
      return sendText(response, 404, 'no encontrado'); // "%" mal formado
    }
    if (!filePath.startsWith(PUBLIC_DIR)) return sendText(response, 403, 'prohibido');
    try {
      const content = await readFile(filePath);
      response.writeHead(200, { 'content-type': CONTENT_TYPES[extname(filePath)] ?? 'application/octet-stream', ...SECURITY_HEADERS });
      response.end(content);
    } catch {
      sendText(response, 404, 'no encontrado');
    }
  });

  server.listen(port, host, () => printStartupBanner(host, (server.address() as { port: number }).port));
  return server;
}

function printStartupBanner(host: string, port: number) {
  console.log(`\n  Agente de reclamos · Tienda Andina`);
  const reachableHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
  console.log(`  UI:      http://${reachableHost}:${port} (escucha en ${host})`);
  console.log(`  Modelo:  ${CONFIG.MODEL} · tope ${CONFIG.MAX_ITERATIONS} vueltas · presupuesto ${CONFIG.TOKEN_BUDGET} tokens`);
  console.log('  API key: cada visitante pone la suya en la UI; el navegador la manda directo a api.anthropic.com.');
  if (!existsSync(ENGINE_FILE)) console.log('  ⚠  Falta public/build/engine.js: corre npm run build:web (npm run dev lo hace solo).');
  console.log('');
}
