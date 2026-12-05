// Pipeline de controles para cada llamada a herramienta (sección 5 de la arquitectura).
import type { CutReason, EscalatedCase, LogEntry, ValidationCode } from '../agent/events.js';
import type { Session } from '../agent/session.js';
import { TOOLS_BY_NAME, TOOL_NAMES, openEscalatedCase, type ToolArgs } from './catalog.js';
import { buildCallKey, markOrdersAsSeen, normalizeOrderNumber, summarizeResult, validateSchema } from './guards.js';

export interface ToolCallResult {
  result: unknown;
  isError: boolean;
  entry: LogEntry;
}

type NewLogEntry = Omit<LogEntry, 'seq' | 'timestamp' | 'session_id' | 'tokens_total'>;

/** Agrega una entrada al registro y completa los campos que pone el sistema. */
export function appendLogEntry(session: Session, fields: NewLogEntry): LogEntry {
  const entry: LogEntry = {
    seq: session.log.length + 1,
    timestamp: new Date().toISOString(),
    session_id: session.id,
    tokens_total: session.tokensUsed,
    ...fields,
  };
  session.log.push(entry);
  return entry;
}

const roundToHundredths = (value: number) => Math.round(value * 100) / 100;

const toArgs = (input: unknown): ToolArgs =>
  typeof input === 'object' && input !== null && !Array.isArray(input) ? { ...(input as ToolArgs) } : {};

/**
 * Pipeline de controles para UNA llamada pedida por el modelo:
 * existe → esquema → normalización → pedido visto → caché/repetición → ejecutar → registrar.
 */
export function executeTool(session: Session, toolName: string, input: unknown, iteration: number): ToolCallResult {
  const startedAt = performance.now();
  const tool = TOOLS_BY_NAME.get(toolName);
  const args = toArgs(input);

  // Normaliza el número de pedido antes de calcular la clave, para que "ta 1002" y "TA-1002" cuenten igual.
  const orderNumber = normalizeOrderNumber(args.numero_pedido);
  if (orderNumber) args.numero_pedido = orderNumber;

  const callKey = buildCallKey(toolName, args);
  const repeatCount = (session.callCountsThisTurn.get(callKey) ?? 0) + 1;
  session.callCountsThisTurn.set(callKey, repeatCount);

  const finish = (result: unknown, validation: ValidationCode, fromCache = false): ToolCallResult => {
    const entry = appendLogEntry(session, {
      iteration,
      tool: toolName,
      permission: tool?.permission ?? null,
      args,
      validation,
      from_cache: fromCache,
      repeat_count: repeatCount,
      result_summary: summarizeResult(result),
      duration_ms: roundToHundredths(performance.now() - startedAt),
      source: 'modelo',
    });
    return { result, isError: validation !== 'ok', entry };
  };

  // 1. La herramienta existe (las acciones peligrosas simplemente no existen).
  if (!tool) {
    return finish({ error: 'herramienta_inexistente', disponibles: TOOL_NAMES }, 'herramienta_inexistente');
  }

  // 2. Esquema: tipos, obligatorios, enums, sin campos extra (p. ej. un cliente_id).
  const schemaError = validateSchema(tool.schema, input);
  if (schemaError) return finish({ error: 'argumentos_invalidos', detalle: schemaError }, 'argumentos_invalidos');

  if (tool.takesOrderNumber) {
    // 3. Formato del número de pedido.
    if (!orderNumber) {
      return finish({ error: 'argumentos_invalidos', detalle: 'numero_pedido debe tener formato TA-####' }, 'argumentos_invalidos');
    }
    // 4. Solo números que aparecieron antes en un mensaje del cliente o en un resultado.
    if (!session.seenOrders.has(orderNumber)) {
      return finish(
        {
          error: 'numero_pedido_no_visto',
          detalle: 'Ese número no apareció en la conversación ni en un resultado. Pídeselo al cliente o consulta su historial.',
        },
        'numero_pedido_no_visto',
      );
    }
  }

  // 5. Consulta repetida: no se vuelve a ejecutar; se devuelve lo que ya se sabe.
  const cached = session.resultCache.get(callKey);
  if (cached) {
    return finish(
      { aviso: 'consulta_repetida: ya tienes este dato, no repitas la llamada', resultado_anterior: cached.result },
      cached.validation,
      true,
    );
  }

  // 6. Ejecutar sobre los datos simulados.
  const { result, validation } = tool.run(session, args);

  // Los números de pedido que salen en resultados también cuentan como "vistos".
  if (validation === 'ok') markOrdersAsSeen(session, JSON.stringify(result));
  // Las llamadas rechazadas por montos no se guardan en caché: el modelo puede corregirlas.
  if (validation !== 'monto_fuera_de_rango') {
    session.resultCache.set(callKey, { result, isError: validation !== 'ok', validation });
  }

  // Al modelo, un pedido ajeno se le muestra como "no encontrado" (lo resolvió la herramienta).
  return finish(result, validation);
}

/** Escalamiento que hace el propio sistema al cortar el bucle (tope, presupuesto, repetición). */
export function escalateBySystem(session: Session, reason: CutReason, iteration: number, skippedTools: string[]): EscalatedCase {
  const escalatedCase = openEscalatedCase(session, reason, null);
  appendLogEntry(session, {
    iteration,
    tool: 'escalar_a_humano',
    permission: 'write',
    args: { origen: reason, herramientas_no_ejecutadas: skippedTools },
    validation: 'ok',
    from_cache: false,
    repeat_count: 1,
    result_summary: summarizeResult({ id_caso: escalatedCase.case_id }),
    duration_ms: 0,
    source: 'sistema',
  });
  return escalatedCase;
}
