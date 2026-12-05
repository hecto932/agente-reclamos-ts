// Configuración del prototipo. Todo se puede sobrescribir con variables de entorno.
// Los nombres de las variables de entorno no cambian (MODELO, TOPE_VUELTAS…): son el contrato con .env y Vercel.
// Carga .env si existe (Node >= 20.12). Si no existe, se usan las variables ya exportadas.
try {
  process.loadEnvFile?.('.env');
} catch {
  /* sin .env: está bien, se usa el entorno */
}

/** Lee un número positivo del entorno; si falta o no es válido, usa el valor por defecto. */
function positiveNumberFromEnv(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const CONFIG = {
  /** Modelo de Claude (sección 2 de la arquitectura). */
  MODEL: process.env.MODELO ?? 'claude-sonnet-5-5',
  MAX_OUTPUT_TOKENS: positiveNumberFromEnv(process.env.MAX_TOKENS, 1024),
  /** Tope de vueltas (llamadas al modelo) por mensaje del cliente (especificación, sección 07). */
  MAX_ITERATIONS: positiveNumberFromEnv(process.env.TOPE_VUELTAS, 6),
  /** Presupuesto de tokens (entrada + salida) por conversación. */
  TOKEN_BUDGET: positiveNumberFromEnv(process.env.PRESUPUESTO_TOKENS, 60_000),
  /** Llamadas idénticas dentro de un mismo mensaje que disparan el corte. */
  REPEAT_THRESHOLD: positiveNumberFromEnv(process.env.UMBRAL_REPETICION, 3),
  /** Fecha fija para que las reglas de plazos sean reproducibles. */
  TODAY: process.env.HOY ?? '2026-12-01',
  PORT: positiveNumberFromEnv(process.env.PUERTO, 3000),
  /** Máximo presupuesto de tokens que se puede pedir al abrir una sesión desde la UI. */
  MAX_TOKEN_BUDGET: positiveNumberFromEnv(process.env.PRESUPUESTO_MAXIMO, 200_000),
  /** Máximo tope de vueltas que se puede pedir al abrir una sesión desde la UI. */
  MAX_ITERATIONS_LIMIT: 20,
  /** Fracción del presupuesto a partir de la cual se avisa. */
  BUDGET_WARNING_RATIO: 0.8,
} as const;

export interface AuthConfig {
  /** Código que se canjea por un token. Vacío = autenticación desactivada. */
  accessCode: string;
  /** Secreto de firma (32 bytes o más). */
  secret: string;
  /** Duración del token en minutos. */
  ttlMinutes: number;
}

/**
 * Acceso a la API con bearer token (solo si ACCESS_CODE está definido; en local va vacío).
 * Se lee en cada llamada para que las pruebas puedan inyectar valores.
 */
export function getAuthConfig(): AuthConfig {
  return {
    accessCode: process.env.ACCESS_CODE ?? '',
    secret: process.env.AUTH_TOKEN_SECRET ?? '',
    ttlMinutes: positiveNumberFromEnv(process.env.AUTH_TOKEN_TTL_MINUTES, 60),
  };
}
