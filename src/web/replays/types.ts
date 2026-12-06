// Forma de una grabación: una corrida real de un caso de prueba, para reproducirla en la UI sin API key.
import type Anthropic from '@anthropic-ai/sdk';
import type { AgentEvent, SessionState } from '../../agent/events.js';

export interface ReplaySession extends SessionState {
  system_prompt: string;
  test_case_id: string | null;
}

export interface Replay {
  case_id: string;
  /** Modelo con el que se grabó. */
  model: string;
  /** Fecha ISO de la grabación. */
  recorded_at: string;
  /** La sesión tal como la abrió el motor (antes del primer mensaje). */
  session: ReplaySession;
  /** Eventos del bucle, en el orden en que se emitieron. */
  events: AgentEvent[];
  /** Historial crudo que recibió el modelo al final (para la pestaña Memoria). */
  history: Anthropic.Messages.MessageParam[];
}

/** Resumen para la galería de ejemplos. */
export interface ReplaySummary {
  case_id: string;
  model: string;
  recorded_at: string;
  passed: boolean | null;
}
