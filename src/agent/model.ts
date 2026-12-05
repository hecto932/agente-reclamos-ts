// Acceso a la API de Claude detrás de una interfaz mínima (permite usar un modelo falso en pruebas).
import Anthropic from '@anthropic-ai/sdk';
import type { KeySource } from './events.js';

export type ModelRequest = Anthropic.Messages.MessageCreateParamsNonStreaming;
export type ModelResponse = Anthropic.Messages.Message;

/** Interfaz mínima del modelo: la API real o un modelo falso en pruebas. */
export interface ClaudeModel {
  createMessage(request: ModelRequest): Promise<ModelResponse>;
  /** De dónde sale la API key: del servidor o del usuario (BYOK). Nunca la key misma. */
  keySource?: KeySource;
}

/** Crea un modelo. Sin argumento usa la key del servidor; con argumento, la del usuario (BYOK). */
export type ModelFactory = (userApiKey?: string) => ClaudeModel;

/** Traduce los errores de credenciales de la API a mensajes claros que no repiten la key. */
export function translateApiError(error: unknown): Error {
  if (error instanceof Anthropic.AuthenticationError) return new Error('API key inválida, vencida o deshabilitada.');
  if (error instanceof Anthropic.PermissionDeniedError) return new Error('El rol de la API key en su workspace no permite usar la API.');
  if (error instanceof Anthropic.BadRequestError && /anthropic-workspace-id/i.test(error.message)) {
    return new Error('La API key está limitada a la organización; crea una limitada a un solo workspace.');
  }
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
    createMessage: (request) =>
      client.messages.create(request).catch((error: unknown) => {
        throw translateApiError(error);
      }),
  };
};
