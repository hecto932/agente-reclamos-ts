// Acceso a la API de Claude detrás de una interfaz mínima (permite usar un modelo falso en pruebas).
import Anthropic from '@anthropic-ai/sdk';
import type { KeySource } from './events.js';

export type ModelRequest = Anthropic.Messages.MessageCreateParamsNonStreaming;
export type ModelResponse = Anthropic.Messages.Message;

/** Opciones de una llamada al modelo. */
export interface ModelCallOptions {
  /** Corta la petición de red si la persona cancela el turno. */
  signal?: AbortSignal;
}

/** Lo que ve el cliente cuando cancela un turno (botón Detener, u Olvidar la key a mitad de un mensaje). */
export const TURN_CANCELLED_MESSAGE = 'Turno cancelado: no se envió nada más a Claude.';

/** Interfaz mínima del modelo: la API real o un modelo falso en pruebas. */
export interface ClaudeModel {
  createMessage(request: ModelRequest, options?: ModelCallOptions): Promise<ModelResponse>;
  /** De dónde sale la API key: del servidor o del usuario (BYOK). Nunca la key misma. */
  keySource?: KeySource;
}

/** Crea un modelo. Sin argumento usa la key del servidor; con argumento, la del usuario (BYOK). */
export type ModelFactory = (userApiKey?: string) => ClaudeModel;

const INSUFFICIENT_CREDIT_MESSAGE = 'Tu cuenta de Anthropic no tiene saldo suficiente. Revisa la facturación en platform.claude.com.';

/**
 * Traduce los errores de la API a mensajes claros que no repiten la key ni el texto crudo del servidor.
 * El orden importa: las clases más específicas van antes que sus padres.
 */
export function translateApiError(error: unknown): Error {
  if (error instanceof Anthropic.APIUserAbortError) return new Error(TURN_CANCELLED_MESSAGE);
  if (error instanceof Anthropic.APIConnectionTimeoutError) return new Error('Claude tardó demasiado en responder. Intenta de nuevo.');
  if (error instanceof Anthropic.APIConnectionError) {
    return new Error('No se pudo conectar con api.anthropic.com. Revisa tu conexión e intenta de nuevo.');
  }
  if (error instanceof Anthropic.AuthenticationError) return new Error('API key inválida, vencida o deshabilitada.');
  if (error instanceof Anthropic.PermissionDeniedError) return new Error('El rol de la API key en su workspace no permite usar la API.');
  if (error instanceof Anthropic.PaymentRequiredError) return new Error(INSUFFICIENT_CREDIT_MESSAGE);
  if (error instanceof Anthropic.BadRequestError && /credit balance/i.test(error.message)) return new Error(INSUFFICIENT_CREDIT_MESSAGE);
  if (error instanceof Anthropic.BadRequestError && /anthropic-workspace-id/i.test(error.message)) {
    return new Error('La API key está limitada a la organización; crea una limitada a un solo workspace.');
  }
  if (error instanceof Anthropic.RateLimitError) return new Error('Tu cuenta llegó a su límite de uso (429). Espera un momento e intenta de nuevo.');
  if (error instanceof Anthropic.OverloadedError) return new Error('La API de Anthropic está saturada en este momento. Intenta de nuevo en unos segundos.');
  if (error instanceof Anthropic.InternalServerError) return new Error('La API de Anthropic falló por dentro. Intenta de nuevo en unos segundos.');
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Modelo real. Sin `userApiKey` usa ANTHROPIC_API_KEY del entorno (key del servidor);
 * con `userApiKey` crea un cliente solo para esa petición (key del usuario, nunca se guarda).
 */
export const createAnthropicModel: ModelFactory = (userApiKey) => {
  if (!userApiKey && !process.env.ANTHROPIC_API_KEY) {
    throw new Error('Falta ANTHROPIC_API_KEY. Expórtala o ponla en el archivo .env (ver .env.example).');
  }
  // Sin apiKey explícita, el SDK lee ANTHROPIC_API_KEY.
  const client = userApiKey ? new Anthropic({ apiKey: userApiKey }) : new Anthropic();
  return {
    keySource: userApiKey ? 'user' : 'server',
    createMessage: (request, options) =>
      client.messages.create(request, { signal: options?.signal }).catch((error: unknown) => {
        throw translateApiError(error);
      }),
  };
};
