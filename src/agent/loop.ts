// Bucle decidir → ejecutar → observar (sección 2 de la arquitectura).
// Un "turno" es un mensaje del cliente; cada "vuelta" (iteration) es una llamada al modelo dentro del turno.
import type Anthropic from '@anthropic-ai/sdk';
import { CONFIG } from '../config.js';
import { escalateBySystem, executeTool } from '../tools/executor.js';
import { CLAUDE_TOOL_DEFINITIONS } from '../tools/catalog.js';
import { markOrdersAsSeen } from '../tools/guards.js';
import type { CutReason, EmitEvent, RequestedTool } from './events.js';
import { TURN_CANCELLED_MESSAGE, type ClaudeModel, type ModelResponse } from './model.js';
import type { Session } from './session.js';
import { buildSystemPrompt } from './system-prompt.js';

export interface TurnResult {
  answer: string;
  iterations: number;
  cut: CutReason | null;
}

interface ModelDecision {
  stopReason: string | null;
  text: string;
  requestedTools: RequestedTool[];
  content: ModelResponse['content'];
}

const FALLBACK_ANSWER = 'Disculpa, no pude generar una respuesta. ¿Me cuentas de nuevo qué pasó con tu pedido?';

const cutAnswer = (caseId: string) => `Tu caso pasó a nuestro equipo de posventa con el número ${caseId}; te contactarán pronto.`;

const doNothing: EmitEvent = () => {};

export interface ProcessOptions {
  /**
   * Se espera antes de cada nueva llamada al modelo dentro del turno (desde la vuelta 2).
   * La UI lo usa en el modo "paso a paso": el agente no vuelve a llamar a Claude hasta que la persona avance.
   */
  beforeIteration?: (iteration: number) => Promise<void>;
  /** Cancela el turno (botón Detener, u Olvidar la key): corta la petición en curso y deshace el turno. */
  signal?: AbortSignal;
}

/**
 * Espera `promise`, pero falla en cuanto se cancela el turno, aunque `promise` no sepa de la señal
 * (la pausa del modo paso a paso, o un modelo que la ignora).
 */
function untilCancelled<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(new Error(TURN_CANCELLED_MESSAGE));
    if (signal.aborted) return cancel();
    signal.addEventListener('abort', cancel, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

/** Procesa un mensaje del cliente hasta obtener una respuesta final o un corte del sistema. */
export async function processMessage(
  session: Session,
  text: string,
  model: ClaudeModel,
  emit: EmitEvent = doNothing,
  options: ProcessOptions = {},
): Promise<TurnResult> {
  if (session.busy) throw new Error('La sesión ya está procesando un mensaje.');
  session.busy = true;
  const historyLengthBefore = session.messages.length;
  const { signal } = options;

  try {
    if (signal?.aborted) throw new Error(TURN_CANCELLED_MESSAGE);
    startTurn(session, text, model, emit);

    for (let iteration = 1; ; iteration++) {
      if (iteration > 1 && options.beforeIteration) await untilCancelled(options.beforeIteration(iteration), signal);

      // Presupuesto por conversación: si ya se agotó, no se llama más al modelo.
      if (session.isBudgetExhausted()) {
        emit({ type: 'alert', level: 'critical', message: `Presupuesto agotado (${session.tokensUsed}/${session.tokenBudget} tokens).` });
        return cutTurn(session, 'presupuesto', iteration - 1, [], emit);
      }

      // ---- DECIDIR ----
      const decision = await decide(session, model, iteration, emit, signal);
      const wantsTools = decision.stopReason === 'tool_use' && decision.requestedTools.length > 0;
      if (!wantsTools) return finishWithAnswer(session, decision.text, iteration, emit);

      session.messages.push({ role: 'assistant', content: decision.content });

      // ---- TOPE DE VUELTAS ----
      // Tras la última vuelta permitida, lo que pida el modelo ya no se ejecuta.
      if (iteration >= session.maxIterations) {
        emit({
          type: 'alert',
          level: 'critical',
          message: `Tope de ${session.maxIterations} vueltas alcanzado: ${decision.requestedTools.length} herramienta(s) sin ejecutar.`,
        });
        return cutTurn(session, 'tope_vueltas', iteration, decision.requestedTools, emit);
      }

      // ---- EJECUTAR + OBSERVAR ----
      const loopDetected = executeRequestedTools(session, decision.requestedTools, iteration, emit);
      if (loopDetected) {
        emit({ type: 'alert', level: 'critical', message: `Misma consulta repetida ${CONFIG.REPEAT_THRESHOLD} veces: posible bucle.` });
        return cutTurn(session, 'repeticion', iteration, [], emit);
      }
    }
  } catch (error) {
    // Si la API falla, se deshace el turno para no dejar el historial a medias.
    session.messages.length = historyLengthBefore;
    throw error;
  } finally {
    session.busy = false;
  }
}

function startTurn(session: Session, text: string, model: ClaudeModel, emit: EmitEvent): void {
  // Los números de pedido del mensaje del cliente pasan a "vistos" (5.1).
  const detectedOrders = markOrdersAsSeen(session, text);
  session.callCountsThisTurn.clear(); // la detección de bucles es por mensaje
  session.messages.push({ role: 'user', content: text });
  emit({
    type: 'turn_start',
    text,
    detected_orders: detectedOrders,
    max_iterations: session.maxIterations,
    key_source: model.keySource ?? 'server',
  });
}

/** Llama al modelo, suma el consumo y separa el texto de las herramientas pedidas. */
async function decide(session: Session, model: ClaudeModel, iteration: number, emit: EmitEvent, signal?: AbortSignal): Promise<ModelDecision> {
  emit({ type: 'iteration_start', iteration, max_iterations: session.maxIterations });

  const startedAt = performance.now();
  const request = {
    model: CONFIG.MODEL,
    max_tokens: CONFIG.MAX_OUTPUT_TOKENS,
    system: buildSystemPrompt(session),
    tools: CLAUDE_TOOL_DEFINITIONS,
    messages: session.messages,
  };
  // Sin señal, la llamada queda igual que siempre (un solo argumento).
  const response = await (signal ? untilCancelled(model.createMessage(request, { signal }), signal) : model.createMessage(request));
  const durationMs = Math.round(performance.now() - startedAt);

  trackTokenUsage(session, response.usage, emit);
  const decision = splitModelResponse(response);

  emit({
    type: 'model_response',
    iteration,
    stop_reason: decision.stopReason,
    text: decision.text,
    requested_tools: decision.requestedTools,
    input_tokens: Number(response.usage?.input_tokens) || 0,
    output_tokens: Number(response.usage?.output_tokens) || 0,
    tokens_used: session.tokensUsed,
    token_budget: session.tokenBudget,
    duration_ms: durationMs,
  });
  return decision;
}

function trackTokenUsage(session: Session, usage: ModelResponse['usage'] | undefined, emit: EmitEvent): void {
  const spent = Number(usage?.input_tokens) + Number(usage?.output_tokens);
  if (Number.isFinite(spent)) {
    session.tokensUsed += spent;
  } else {
    // Sin el consumo no se puede saber cuánto queda. Sumar NaN apagaría el corte por presupuesto para siempre,
    // así que el control falla cerrado: el presupuesto se da por agotado y no se vuelve a llamar al modelo.
    session.tokensUsed = Math.max(session.tokensUsed, session.tokenBudget);
    emit({ type: 'alert', level: 'critical', message: 'La API no informó el consumo de esta llamada: por seguridad, el presupuesto se da por agotado.' });
  }
  const usedRatio = session.tokensUsed / session.tokenBudget;
  if (!session.budgetWarningSent && usedRatio >= CONFIG.BUDGET_WARNING_RATIO) {
    session.budgetWarningSent = true;
    emit({ type: 'alert', level: 'warning', message: `Consumo al ${Math.round(usedRatio * 100)} % del presupuesto.` });
  }
}

function splitModelResponse(response: ModelResponse): ModelDecision {
  const textParts: string[] = [];
  const requestedTools: RequestedTool[] = [];
  for (const block of response.content) {
    if (block.type === 'text') textParts.push(block.text);
    else if (block.type === 'tool_use') requestedTools.push({ id: block.id, name: block.name, input: block.input });
  }
  return { stopReason: response.stop_reason, text: textParts.join('\n').trim(), requestedTools, content: response.content };
}

/** Ejecuta las herramientas pedidas y devuelve sus resultados al modelo. Devuelve true si detectó un bucle. */
function executeRequestedTools(session: Session, requestedTools: RequestedTool[], iteration: number, emit: EmitEvent): boolean {
  const toolResults: Anthropic.Messages.ToolResultBlockParam[] = [];
  let loopDetected = false;

  for (const requested of requestedTools) {
    const call = executeTool(session, requested.name, requested.input, iteration);
    emit({ type: 'tool_result', iteration, entry: call.entry, result: call.result, is_error: call.isError });
    toolResults.push({ type: 'tool_result', tool_use_id: requested.id, is_error: call.isError, content: JSON.stringify(call.result) });
    if (call.entry.repeat_count >= CONFIG.REPEAT_THRESHOLD) loopDetected = true;
  }

  session.messages.push({ role: 'user', content: toolResults });
  emit({ type: 'state', state: session.toState() });
  return loopDetected;
}

function finishWithAnswer(session: Session, modelText: string, iteration: number, emit: EmitEvent): TurnResult {
  const answer = modelText || FALLBACK_ANSWER;
  // Se guarda solo el texto (por si la respuesta se cortó a mitad de un tool_use).
  session.messages.push({ role: 'assistant', content: answer });
  emit({ type: 'answer', text: answer, iterations: iteration, cut: null });
  emit({ type: 'state', state: session.toState() });
  return { answer, iterations: iteration, cut: null };
}

/** El sistema corta el bucle: escala el caso y responde al cliente con el número de caso. */
function cutTurn(session: Session, reason: CutReason, iteration: number, skippedTools: RequestedTool[], emit: EmitEvent): TurnResult {
  // Si el modelo pidió herramientas que no se ejecutarán, se les responde con error
  // para mantener el historial válido (cada tool_use necesita su tool_result).
  if (skippedTools.length) {
    session.messages.push({
      role: 'user',
      content: skippedTools.map((tool) => ({
        type: 'tool_result' as const,
        tool_use_id: tool.id,
        is_error: true,
        content: JSON.stringify({ error: 'no_ejecutada', motivo: reason }),
      })),
    });
  }

  const skippedToolNames = skippedTools.map((tool) => tool.name);
  const escalatedCase = escalateBySystem(session, reason, iteration, skippedToolNames);
  const answer = cutAnswer(escalatedCase.case_id);
  session.messages.push({ role: 'assistant', content: answer });

  emit({ type: 'cut', reason, iteration, case_id: escalatedCase.case_id, skipped_tools: skippedToolNames });
  emit({ type: 'answer', text: answer, iterations: iteration, cut: reason });
  emit({ type: 'state', state: session.toState() });
  return { answer, iterations: iteration, cut: reason };
}
