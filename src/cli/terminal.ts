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

export function printEvent(event: AgentEvent): void {
  switch (event.type) {
    case 'turn_start':
      console.log(colors.gray(`  ↳ pedidos detectados en el mensaje: ${event.detected_orders.join(', ') || 'ninguno'} · tope ${event.max_iterations} vueltas`));
      break;
    case 'iteration_start':
      console.log(colors.blue(`  ┌ vuelta ${event.iteration}/${event.max_iterations} · DECIDIR`));
      break;
    case 'model_response': {
      const requested = event.requested_tools.map((tool) => `${tool.name}(${JSON.stringify(tool.input)})`).join(', ');
      console.log(
        colors.blue(
          `  │ stop_reason=${event.stop_reason} · ${event.duration_ms} ms · tokens +${event.input_tokens}/${event.output_tokens} (total ${event.tokens_used}/${event.token_budget})`,
        ),
      );
      if (event.text && event.requested_tools.length) {
        console.log(colors.gray(`  │ piensa: ${event.text.replace(/\n/g, ' ').slice(0, MAX_THOUGHT_PREVIEW)}`));
      }
      if (requested) console.log(colors.blue(`  │ pide: ${requested}`));
      break;
    }
    case 'tool_result': {
      const { entry } = event;
      const validation = entry.validation === 'ok' ? colors.green('ok') : colors.red(entry.validation);
      const cacheTag = entry.from_cache ? colors.yellow(' [caché]') : '';
      console.log(`  │ ${colors.magenta('EJECUTAR')} ${entry.tool} → ${validation}${cacheTag} ${colors.gray(entry.result_summary)}`);
      break;
    }
    case 'alert':
      console.log((event.level === 'critical' ? colors.red : colors.yellow)(`  ! ${event.message}`));
      break;
    case 'cut':
      console.log(colors.red(`  ✖ CORTE por ${event.reason} en la vuelta ${event.iteration} → escalado como ${event.case_id}`));
      break;
    case 'answer':
      console.log(colors.green(`  └ respuesta (${event.iterations} vuelta(s))`));
      break;
    case 'error':
      console.log(colors.red(`  error: ${event.message}`));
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
