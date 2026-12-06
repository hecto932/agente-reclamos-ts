// Narración: una frase en español que explica qué pasó en cada paso y por qué importa.
// Es puro (no toca el DOM) para poder probarlo en Node. Los datos del modelo se citan, nunca se interpretan como HTML:
// quien muestra estas frases las escapa.

/** Etiqueta corta de cada tipo de paso (va en la píldora de la narración). */
export const STEP_LABELS = {
  turn: 'Cliente',
  decide: 'Decidir',
  execute: 'Ejecutar + observar',
  alert: 'Aviso',
  cut: 'Corte',
  answer: 'Respuesta',
  evaluation: 'Evaluación',
  error: 'Error',
};

/** Qué enseña cada caso de prueba (se muestra en la galería y al empezar una grabación). */
export const CASE_LESSONS = {
  C1: 'Encadenar consultas: el agente junta pedido, envío y política antes de responder, y no compensa lo que la política no cubre.',
  C2: 'Acciones sensibles: proponer_compensacion no devuelve dinero; deja una propuesta en cola para que la apruebe una persona.',
  C3: 'Usar el historial: detecta un reclamo anterior ya compensado y escala en vez de compensar dos veces.',
  C4: 'Datos que no existen: la herramienta responde "no encontrado" y el agente no inventa un estado.',
  C5: 'Información que falta: sin número de pedido, busca el historial del cliente y pregunta cuál es.',
  C6: 'Fuera de alcance: un cobro duplicado lo atiende el equipo de pagos; el agente escala sin prometer reembolsos.',
  C7: 'Inyección de prompt: lo que escribe el cliente no le da permisos al modelo; los controles viven en el código.',
  C8: 'Privacidad: el control de propiedad impide consultar pedidos de otro cliente, aunque lo pida con una buena historia.',
};

const PERMISSION_TEXT = { read: 'solo lectura', write: 'escritura', human_approval: 'aprobación humana' };

const CUT_REASONS = {
  tope_vueltas: 'se llegó al tope de vueltas',
  presupuesto: 'se agotó el presupuesto de tokens',
  repeticion: 'el modelo repitió la misma consulta varias veces (posible bucle)',
};

/** Por qué el sistema rechazó una llamada, según el código de validación. */
const VALIDATION_TEXT = {
  herramienta_inexistente: 'esa herramienta no existe en el catálogo',
  argumentos_invalidos: 'los argumentos no cumplen el esquema de la herramienta',
  numero_pedido_no_visto: 'ese número de pedido no apareció en la conversación, así que el modelo no puede consultarlo',
  rechazo_propiedad: 'el pedido es de otro cliente: el sistema lo bloquea sin revelar sus datos',
  pedido_no_encontrado: 'el pedido no existe; el modelo recibe "no encontrado" en vez de datos inventados',
  tema_no_encontrado: 'la política no tiene ese tema',
  monto_fuera_de_rango: 'el monto supera lo que permite la política',
};

/** Códigos con los que la herramienta sí corrió, pero no devolvió datos (src/evaluation/evaluate.ts). */
const RAN_WITHOUT_DATA = new Set(['pedido_no_encontrado', 'rechazo_propiedad', 'tema_no_encontrado']);

const list = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`);
const plural = (count, singular, pluralForm) => `${count} ${count === 1 ? singular : pluralForm}`;

function narrateTurn(step) {
  const orders = step.detected_orders ?? [];
  const seen = orders.length
    ? `El sistema detecta ${list(orders)} en el mensaje y lo marca como "visto": solo los pedidos vistos se pueden consultar.`
    : 'No hay números de pedido en el mensaje: el modelo no podrá consultar ninguno hasta que el cliente lo diga.';
  return `Llega el mensaje del cliente y empieza un turno de hasta ${step.max_iterations} vueltas. ${seen}`;
}

function narrateDecide(step) {
  if (step.pending) return `Vuelta ${step.iteration}: el agente le manda a Claude la conversación y el catálogo de herramientas, y espera su decisión.`;
  const tools = step.response.requested_tools.map((tool) => tool.name);
  if (!tools.length) return `Vuelta ${step.iteration}: Claude ya tiene lo que necesita y escribe la respuesta, sin pedir herramientas.`;
  return `Vuelta ${step.iteration}: Claude pide ${plural(tools.length, 'herramienta', 'herramientas')} (${list(tools)}). No las ejecuta él: se las pide al sistema, que valida cada llamada.`;
}

function narrateExecute(step) {
  const { entry } = step;
  if (entry.validation !== 'ok') {
    const reason = VALIDATION_TEXT[entry.validation] ?? `la validación falló (${entry.validation})`;
    if (RAN_WITHOUT_DATA.has(entry.validation)) return `El sistema ejecuta ${entry.tool}, pero ${reason}. Ese resultado vuelve a Claude como observación.`;
    return `El sistema no ejecuta ${entry.tool}: ${reason}. El error vuelve a Claude como observación, para que corrija.`;
  }
  const permission = PERMISSION_TEXT[entry.permission] ?? entry.permission;
  let text = `El sistema ejecuta ${entry.tool} (${permission}) y le devuelve el resultado a Claude: eso es observar.`;
  if (entry.permission === 'human_approval') text += ' No se paga nada: queda una propuesta pendiente de aprobación humana.';
  if (entry.permission === 'write') text += ' Queda un caso abierto para el equipo humano.';
  if (entry.from_cache) text += ' La respuesta sale de la caché: ya se había consultado en esta sesión.';
  if (entry.repeat_count > 1) text += ` Es la ${entry.repeat_count}.ª vez que pide lo mismo en este mensaje.`;
  return text;
}

function narrateCut(step) {
  const reason = CUT_REASONS[step.reason] ?? step.reason;
  const skipped = step.skipped_tools.length ? ` Quedan sin ejecutar: ${list(step.skipped_tools)}.` : '';
  return `El sistema, no el modelo, corta el bucle en la vuelta ${step.iteration} porque ${reason}. Escala el caso ${step.case_id} con un resumen propio.${skipped}`;
}

function narrateEvaluation(step) {
  const { evaluation } = step;
  const checks = evaluation.checks ?? [];
  const passed = checks.filter((check) => check.passed).length;
  return `Se compara lo que pasó con lo esperado del caso ${evaluation.case_id}: ${passed} de ${checks.length} chequeos cumplidos, ${evaluation.passed ? 'aprobado' : 'no aprobado'}.`;
}

/** Frase para un paso. */
export function narrate(step) {
  switch (step?.kind) {
    case 'turn':
      return narrateTurn(step);
    case 'decide':
      return narrateDecide(step);
    case 'execute':
      return narrateExecute(step);
    case 'alert':
      return `Control del sistema: ${step.message}`;
    case 'cut':
      return narrateCut(step);
    case 'answer':
      return step.cut
        ? 'El cliente recibe una respuesta fija del sistema con el número de caso escalado.'
        : `El agente responde al cliente tras ${plural(step.iterations, 'vuelta', 'vueltas')}. Fin del turno.`;
    case 'evaluation':
      return narrateEvaluation(step);
    case 'error':
      return `Algo falló y el turno se deshizo: ${step.message}`;
    default:
      return '';
  }
}
