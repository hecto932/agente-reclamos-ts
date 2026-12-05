// Utilidades HTTP sin dependencias (node:http) compartidas por la API y el servidor local.
import type { IncomingMessage, ServerResponse } from 'node:http';

/** Tamaño máximo del cuerpo de una petición, en bytes (el texto del cliente es corto). */
export const MAX_BODY_BYTES = 64 * 1024;

/** Error con código HTTP: el manejador de la API lo convierte en la respuesta. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const BASE_API_HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

export function sendJson(response: ServerResponse, status: number, body: unknown, extraHeaders: Record<string, string> = {}): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...BASE_API_HEADERS, ...extraHeaders });
  response.end(JSON.stringify(body));
}

/** Abre una respuesta de streaming NDJSON (un objeto JSON por línea). */
export function startNdjsonStream(response: ServerResponse): (value: unknown) => void {
  response.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', ...BASE_API_HEADERS });
  return (value) => response.write(`${JSON.stringify(value)}\n`);
}

/**
 * Lee el cuerpo como JSON. Junta los trozos como Buffer y corta en cuanto supera MAX_BODY_BYTES
 * (medido en bytes, no en caracteres). Un cuerpo vacío o que no es un objeto JSON devuelve {}.
 */
export async function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of request) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    totalBytes += buffer.byteLength;
    if (totalBytes > MAX_BODY_BYTES) throw new HttpError(413, 'cuerpo demasiado grande');
    chunks.push(buffer);
  }
  if (totalBytes === 0) return {};
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks, totalBytes).toString('utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function getHeader(request: IncomingMessage, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

export function getClientIp(request: IncomingMessage): string {
  return getHeader(request, 'x-forwarded-for')?.split(',')[0].trim() || request.socket.remoteAddress || 'desconocida';
}

/**
 * Ruta pedida. En Vercel todas las rutas /api/* se reescriben a la función /api con `?__path=/resto`;
 * en local llega tal cual.
 */
export function resolveApiPath(url: URL): string {
  const rewrittenPath = url.searchParams.get('__path');
  const isVercelRewrite = url.pathname.replace(/\/$/, '') === '/api' && rewrittenPath;
  if (!isVercelRewrite) return url.pathname;
  return `/api${rewrittenPath.startsWith('/') ? rewrittenPath : `/${rewrittenPath}`}`;
}
