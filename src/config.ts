// Configuración del prototipo. Todo se puede sobrescribir con variables de entorno.
// Los nombres de las variables de entorno no cambian (MODELO, TOPE_VUELTAS…): son el contrato con .env y Vercel.
// - En Node (CLI y servidor local): process.env, y carga .env si existe (Node >= 20.12).
// - En el navegador: __WEB_ENV__, que el build reemplaza por la lista blanca de src/web/web-env.ts.

/** Lo define esbuild al empaquetar para el navegador; en Node no existe. */
declare const __WEB_ENV__: Record<string, string | undefined> | undefined;

const isBrowserBundle = typeof __WEB_ENV__ !== 'undefined';
if (!isBrowserBundle) {
  try {
    process.loadEnvFile?.('.env');
  } catch {
    /* sin .env: está bien, se usa el entorno */
  }
}
const env: Record<string, string | undefined> = isBrowserBundle ? __WEB_ENV__ : process.env;

/** Lee un número positivo del entorno; si falta o no es válido, usa el valor por defecto. */
function positiveNumberFromEnv(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const CONFIG = {
  /** Modelo de Claude (sección 2 de la arquitectura). */
  MODEL: env.MODELO ?? 'claude-sonnet-5-5',
  MAX_OUTPUT_TOKENS: positiveNumberFromEnv(env.MAX_TOKENS, 1024),
  /** Tope de vueltas (llamadas al modelo) por mensaje del cliente (especificación, sección 07). */
  MAX_ITERATIONS: positiveNumberFromEnv(env.TOPE_VUELTAS, 6),
  /** Presupuesto de tokens (entrada + salida) por conversación. */
  TOKEN_BUDGET: positiveNumberFromEnv(env.PRESUPUESTO_TOKENS, 60_000),
  /** Llamadas idénticas dentro de un mismo mensaje que disparan el corte. */
  REPEAT_THRESHOLD: positiveNumberFromEnv(env.UMBRAL_REPETICION, 3),
  /** Fecha fija para que las reglas de plazos sean reproducibles. */
  TODAY: env.HOY ?? '2026-12-01',
  PORT: positiveNumberFromEnv(env.PUERTO, 3000),
  /** Interfaz del servidor local. Por defecto solo esta máquina; HOST=0.0.0.0 lo expone en la red. */
  HOST: env.HOST ?? '127.0.0.1',
  /** Máximo presupuesto de tokens que se puede pedir al abrir una sesión desde la UI. */
  MAX_TOKEN_BUDGET: positiveNumberFromEnv(env.PRESUPUESTO_MAXIMO, 200_000),
  /** Máximo tope de vueltas que se puede pedir al abrir una sesión desde la UI. */
  MAX_ITERATIONS_LIMIT: 20,
  /** Largo máximo de un mensaje del cliente (caracteres). Un pegado enorme por error se cobraría entero en cada vuelta. */
  MAX_MESSAGE_LENGTH: 4000,
  /** Fracción del presupuesto a partir de la cual se avisa. */
  BUDGET_WARNING_RATIO: 0.8,
  /** Commit desplegado (Vercel lo define al compilar); null en local. */
  DEPLOYED_COMMIT: env.VERCEL_GIT_COMMIT_SHA ?? null,
  /** Código fuente público: lo que corre en el navegador sale de aquí. */
  REPOSITORY_URL: 'https://github.com/hecto932/agente-reclamos-ts',
} as const;
