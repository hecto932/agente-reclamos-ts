// Variables que el build mete en el bundle del navegador (scripts/web-build-options.ts).
// Es una LISTA BLANCA: todo lo que está aquí queda público en el sitio. Nunca agregues keys ni secretos.

export const WEB_ENV_KEYS = [
  'MODELO',
  'MAX_TOKENS',
  'TOPE_VUELTAS',
  'PRESUPUESTO_TOKENS',
  'PRESUPUESTO_MAXIMO',
  'UMBRAL_REPETICION',
  'HOY',
  /** Commit desplegado (lo define Vercel): la UI lo muestra para comparar con el código público. */
  'VERCEL_GIT_COMMIT_SHA',
] as const;

export type WebEnv = Partial<Record<(typeof WEB_ENV_KEYS)[number], string>>;

/** Toma del entorno solo las variables de la lista blanca que tienen valor. */
export function pickWebEnv(env: Record<string, string | undefined>): WebEnv {
  const picked: WebEnv = {};
  for (const name of WEB_ENV_KEYS) {
    const value = env[name];
    if (value) picked[name] = value;
  }
  return picked;
}
