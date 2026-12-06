// Línea de tiempo del flujo: convierte el stream de eventos del bucle en PASOS visibles.
// Es puro (no toca el DOM): lo usan el modo en vivo y las grabaciones, y se prueba en Node.
//
// Un paso es lo que la persona avanza con "Siguiente":
//   turn       el mensaje del cliente que abre el turno
//   decide     una vuelta: iteration_start + model_response (mientras espera al modelo, `pending`)
//   execute    una herramienta ejecutada y su resultado (ejecutar + observar)
//   alert · cut · answer · evaluation · error
// Los eventos `state` no son pasos: se cuelgan del último paso, para mostrar la sesión tal como quedó ahí.

/** Pasos que mueven el diagrama del bucle a una fase; los que no están aquí la dejan como estaba. */
const STEP_PHASES = { turn: 'idle', execute: 'observe', answer: 'answer', cut: 'cut', error: 'idle' };

export function createTimeline() {
  /** @type {Array<Record<string, any>>} */
  const steps = [];
  const last = () => steps[steps.length - 1];
  const add = (step) => {
    steps.push(step);
    return { index: steps.length - 1, change: 'added' };
  };

  /** Agrega un evento. Devuelve qué paso cambió: { index, change: 'added' | 'updated' | 'state' }, o null. */
  function push(event) {
    switch (event.type) {
      case 'turn_start':
        return add({ kind: 'turn', text: event.text, detected_orders: event.detected_orders, max_iterations: event.max_iterations, key_source: event.key_source });
      case 'iteration_start':
        return add({ kind: 'decide', iteration: event.iteration, max_iterations: event.max_iterations, pending: true, response: null });
      case 'model_response': {
        const index = steps.findLastIndex((step) => step.kind === 'decide' && step.iteration === event.iteration && step.pending);
        if (index < 0) return null;
        Object.assign(steps[index], { pending: false, response: event });
        return { index, change: 'updated' };
      }
      case 'tool_result':
        return add({ kind: 'execute', iteration: event.iteration, entry: event.entry, result: event.result, is_error: event.is_error });
      case 'alert':
        return add({ kind: 'alert', level: event.level, message: event.message });
      case 'cut':
        return add({ kind: 'cut', reason: event.reason, iteration: event.iteration, case_id: event.case_id, skipped_tools: event.skipped_tools });
      case 'answer':
        return add({ kind: 'answer', text: event.text, iterations: event.iterations, cut: event.cut });
      case 'evaluation':
        return add({ kind: 'evaluation', evaluation: event.evaluation });
      case 'error':
        return add({ kind: 'error', message: event.message });
      case 'state': {
        if (!steps.length) return null;
        last().state = event.state;
        return { index: steps.length - 1, change: 'state' };
      }
      default:
        return null;
    }
  }

  return { steps, push };
}

/** Arma una línea de tiempo completa a partir de una lista de eventos (una grabación). */
export function timelineFromEvents(events) {
  const timeline = createTimeline();
  for (const event of events) timeline.push(event);
  return timeline;
}

/** Fase del diagrama del bucle mientras se muestra `step`, o null si no la cambia. */
export function phaseOf(step) {
  if (!step) return 'idle';
  if (step.kind === 'decide') return 'decide';
  return STEP_PHASES[step.kind] ?? null;
}

/**
 * Cómo está todo después de mostrar los primeros `count` pasos: fase del diagrama, vuelta actual,
 * tope, tokens usados y el último estado de sesión conocido. Sirve para retroceder en una grabación.
 */
export function snapshotAt(steps, count) {
  const snapshot = { phase: 'idle', iteration: 0, max_iterations: null, tokens_used: null, state: null };
  for (const step of steps.slice(0, count)) {
    snapshot.phase = phaseOf(step) ?? snapshot.phase;
    if (step.kind === 'turn') {
      snapshot.iteration = 0;
      snapshot.max_iterations = step.max_iterations;
    }
    if (step.kind === 'decide') {
      snapshot.iteration = step.iteration;
      snapshot.max_iterations = step.max_iterations;
      if (step.response) snapshot.tokens_used = step.response.tokens_used;
    }
    if (step.state) {
      snapshot.state = step.state;
      snapshot.tokens_used = step.state.tokens_used;
    }
  }
  return snapshot;
}

/** Cuánto se espera antes de mostrar el paso (ms, a velocidad 1×): más tiempo donde hay más que leer. */
export function readingTime(step) {
  const base = { turn: 2200, decide: 2600, execute: 2800, alert: 2200, cut: 3200, answer: 3400, evaluation: 3600, error: 2400 }[step?.kind] ?? 2000;
  const tools = step?.kind === 'decide' ? (step.response?.requested_tools.length ?? 0) * 400 : 0;
  return base + tools;
}
