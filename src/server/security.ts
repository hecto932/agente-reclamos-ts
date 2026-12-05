// Única fuente de los headers de seguridad y del manejo de API keys.
// La usan el servidor local, el build de Vercel (scripts/build-vercel.ts) y el motor del navegador (src/web/engine.ts).

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  // La página solo puede hablar con la API de Anthropic. Ni siquiera con su propio servidor:
  // aunque un script quisiera mandar la API key a otro sitio, el navegador lo bloquea.
  "connect-src https://api.anthropic.com", // = ANTHROPIC_API_URL de src/web/browser-model.ts
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');

/** Headers de seguridad para la página. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  // Otra pestaña que abra esta página (o que esta abra) no puede tocar su window.
  'Cross-Origin-Opener-Policy': 'same-origin',
};

/** Formato aceptado para la API key del visitante (public/js/byok.js valida lo mismo). */
export const API_KEY_PATTERN = /^sk-ant-[A-Za-z0-9_-]{13,293}$/;

const ANY_API_KEY = /sk-ant-[A-Za-z0-9_-]+/g;

/** Reemplaza cualquier API key de Anthropic que aparezca en un texto. */
export function redactApiKeys(text: string): string {
  return text.replace(ANY_API_KEY, 'sk-ant-***');
}
