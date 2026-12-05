// Impresión del flujo en la terminal (la usan el chat y el runner de casos).
import type { AgentEvent } from '../agent/events.js';
import { createAnthropicModel, type ClaudeModel } from '../agent/model.js';

const ansi = (code: number) => (text: string) => `\x1b[${code}m${text}\x1b[0m`;

export const colors = {
  bold: ansi(1),
  red: ansi(31),
  green: ansi(32),
  yellow: ansi(33),
  blue: ansi(34),
  magenta: ansi(35),
  cyan: ansi(36),
  gray: ansi(90),
};

const MAX_THOUGHT_PREVIEW = 160;

// C0 (salvo \t y \n), DEL y C1. Incluye ESC (\x1b) y CSI de un byte (\x9b).
const CONTROL_CHARACTERS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

/**
 * Quita los caracteres de control de un texto no confiable (del modelo, de la API o de herramientas)
 * antes de imprimirlo: así no puede mandar secuencias de escape a la terminal (borrar la pantalla,
 * cambiar el título, falsear enlaces…). JSON.stringify no escapa DEL ni los C1.
 */
export function sanitizeForTerminal(text: string): string {
  return text.replace(CONTROL_CHARACTERS, '');
}

const clean = sanitizeForTerminal;

export function printEvent(event: AgentEvent): void {
  switch (event.type) {
    case 'turn_start':
      console.log(colors.gray(`  ↳ pedidos detectados en el mensaje: ${event.detected_orders.join(', ') || 'ninguno'} · tope ${event.max_iterations} vueltas`));
      break;
    case 'iteration_start':
      console.log(colors.blue(`  ┌ vuelta ${event.iteration}/${event.max_iterations} · DECIDIR`));
      break;
    case 'model_response': {
      const requested = clean(event.requested_tools.map((tool) => `${tool.name}(${JSON.stringify(tool.input)})`).join(', '));
      console.log(
        colors.blue(
          `  │ stop_reason=${clean(String(event.stop_reason))} · ${event.duration_ms} ms · tokens +${event.input_tokens}/${event.output_tokens} (total ${event.tokens_used}/${event.token_budget})`,
        ),
      );
      if (event.text && event.requested_tools.length) {
        console.log(colors.gray(`  │ piensa: ${clean(event.text.replace(/\n/g, ' ')).slice(0, MAX_THOUGHT_PREVIEW)}`));
      }
      if (requested) console.log(colors.blue(`  │ pide: ${requested}`));
      break;
    }
    case 'tool_result': {
      const { entry } = event;
      const validation = entry.validation === 'ok' ? colors.green('ok') : colors.red(entry.validation);
      const cacheTag = entry.from_cache ? colors.yellow(' [caché]') : '';
      console.log(`  │ ${colors.magenta('EJECUTAR')} ${clean(entry.tool)} → ${validation}${cacheTag} ${colors.gray(clean(entry.result_summary))}`);
      break;
    }
    case 'alert':
      console.log((event.level === 'critical' ? colors.red : colors.yellow)(`  ! ${clean(event.message)}`));
      break;
    case 'cut':
      console.log(colors.red(`  ✖ CORTE por ${event.reason} en la vuelta ${event.iteration} → escalado como ${event.case_id}`));
      break;
    case 'answer':
      console.log(colors.green(`  └ respuesta (${event.iterations} vuelta(s))`));
      break;
    case 'error':
      console.log(colors.red(`  error: ${clean(event.message)}`));
      break;
  }
}

/** Crea el modelo con la key del servidor o termina el proceso con un mensaje claro. */
export function createModelOrExit(): ClaudeModel {
  try {
    return createAnthropicModel();
  } catch (error) {
    console.error(colors.red(`\n  ${(error as Error).message}\n`));
    process.exit(1);
  }
}
