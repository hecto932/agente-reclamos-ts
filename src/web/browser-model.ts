// Modelo para el navegador: el SDK llama DIRECTO a https://api.anthropic.com con la key del visitante.
// La key nunca pasa por el servidor de este sitio (que solo sirve archivos estáticos) y la CSP
// (connect-src https://api.anthropic.com, en src/server/security.ts) impide mandarla a cualquier otro origen.
import Anthropic, { type ClientOptions } from '@anthropic-ai/sdk';
import { translateApiError, type ClaudeModel } from '../agent/model.js';

/** Único destino de la key. Coincide con connect-src de la CSP. */
export const ANTHROPIC_API_URL = 'https://api.anthropic.com';

/** Opciones extra del cliente (en pruebas: un fetch falso y sin reintentos). */
export type BrowserModelOptions = Pick<ClientOptions, 'fetch' | 'maxRetries'>;

/**
 * Crea un modelo para UN mensaje con la key del visitante. No se guarda en ningún lado:
 * cuando termina el mensaje, el cliente y la key quedan sin referencias.
 */
export function createBrowserModel(apiKey: string, options: BrowserModelOptions = {}): ClaudeModel {
  // dangerouslyAllowBrowser: el SDK lo pide porque, con la key del OPERADOR, el navegador la expondría.
  // Aquí la key es del propio visitante, que es justo el caso para el que existe esta opción.
  // baseURL fijo: ninguna configuración puede desviar la key a otro servidor.
  const client = new Anthropic({ apiKey, baseURL: ANTHROPIC_API_URL, dangerouslyAllowBrowser: true, ...options });
  return {
    keySource: 'user',
    createMessage: (request) =>
      client.messages.create(request).catch((error: unknown) => {
        throw translateApiError(error);
      }),
  };
}
