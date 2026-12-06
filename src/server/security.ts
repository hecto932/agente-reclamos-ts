// Única fuente de los headers de seguridad y del manejo de API keys.
// La usan el servidor local, el build de Vercel (scripts/build-vercel.ts) y el motor del navegador (src/web/engine.ts).

/** Directivas que valen tanto en el header como en el <meta> de public/index.html. */
const CSP_DIRECTIVES = [
  // Todo lo que no se permite abajo queda bloqueado (fuentes, objetos, workers, manifest, frames…).
  "default-src 'none'",
  "script-src 'self'",
  // Sin 'unsafe-inline': la UI no usa estilos inline (los medidores usan el.style, que la CSP no bloquea).
  "style-src 'self'",
  // Solo data: (el favicon). La UI no carga imágenes del sitio; sin 'self', una imagen no sirve para mandar datos al hosting.
  'img-src data:',
  // worker-src hereda de script-src ('self'), no de default-src: hay que negarlo aparte. Sin workers ni service workers.
  "worker-src 'none'",
  // La página solo puede hablar con la API de Anthropic. Ni siquiera con su propio servidor:
  // aunque un script quisiera mandar la API key a otro sitio, el navegador lo bloquea.
  'connect-src https://api.anthropic.com', // = ANTHROPIC_API_URL de src/web/browser-model.ts
  "base-uri 'none'",
  // Los formularios de la UI no navegan (preventDefault): ninguno puede mandar datos a ningún lado.
  "form-action 'none'",
  // Trusted Types: el HTML solo entra a la página por la política "ta-html" (setHtml/appendHtml en public/js/dom.js).
  // Cualquier otro innerHTML, eval o <script src> armado a mano lanza un error, venga de donde venga.
  "require-trusted-types-for 'script'",
  'trusted-types ta-html',
];

const CONTENT_SECURITY_POLICY = [...CSP_DIRECTIVES, "frame-ancestors 'none'"].join('; ');

/**
 * La misma política para <meta http-equiv="Content-Security-Policy"> en public/index.html
 * (frame-ancestors no vale en <meta>). Así la garantía viaja con la página aunque se sirva sin headers.
 * test/server/security.test.ts comprueba que el <meta> coincida.
 */
export const META_CONTENT_SECURITY_POLICY = CSP_DIRECTIVES.join('; ');

/** Headers de seguridad para la página. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  // Otra pestaña que abra esta página (o que esta abra) no puede tocar su window.
  'Cross-Origin-Opener-Policy': 'same-origin',
  // Otros sitios no pueden cargar los archivos de esta página (scripts, estilos) como subrecursos.
  'Cross-Origin-Resource-Policy': 'same-origin',
  // Solo HTTPS (los navegadores lo ignoran en http://localhost).
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  // La página no necesita ninguna de estas capacidades del navegador.
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  // Para navegadores viejos que no entienden frame-ancestors.
  'X-Frame-Options': 'DENY',
};

/** Formato aceptado para la API key del visitante. Única definición: la UI valida con `isValidApiKey` del motor. */
export const API_KEY_PATTERN = /^sk-ant-[A-Za-z0-9_-]{13,293}$/;

/** ¿Es un texto con formato de API key? Tolera espacios alrededor (al pegarla suele venir un salto de línea). */
export const isValidApiKey = (value: unknown): value is string => typeof value === 'string' && API_KEY_PATTERN.test(value.trim());

const ANY_API_KEY = /sk-ant-[A-Za-z0-9_-]+/g;

/** Una key completa dentro de un texto más largo (mismo mínimo que API_KEY_PATTERN; sin /g: no guarda estado). */
const API_KEY_INSIDE_TEXT = /sk-ant-[A-Za-z0-9_-]{13,}/;

/** ¿El texto lleva algo con forma de API key? Mencionar solo el prefijo "sk-ant-" no cuenta. */
export const containsApiKey = (text: string): boolean => API_KEY_INSIDE_TEXT.test(text);

/** Reemplaza cualquier API key de Anthropic que aparezca en un texto. */
export function redactApiKeys(text: string): string {
  return text.replace(ANY_API_KEY, 'sk-ant-***');
}
