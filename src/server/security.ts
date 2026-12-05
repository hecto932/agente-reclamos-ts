// Única fuente de los headers de seguridad y del manejo de API keys.
// La usan el servidor local y el build de Vercel (scripts/build-vercel.ts).

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');

/** Headers de seguridad para la página. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

/** Formato aceptado para una API key de Anthropic enviada por el usuario (la UI valida lo mismo). */
export const API_KEY_PATTERN = /^sk-ant-[A-Za-z0-9_-]{13,293}$/;

const ANY_API_KEY = /sk-ant-[A-Za-z0-9_-]+/g;

/** Reemplaza cualquier API key de Anthropic que aparezca en un texto. */
export function redactApiKeys(text: string): string {
  return text.replace(ANY_API_KEY, 'sk-ant-***');
}
