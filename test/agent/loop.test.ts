// Bucle decidir → ejecutar → observar con un modelo FALSO (no usa la API ni gasta tokens).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type Anthropic from '@anthropic-ai/sdk';
import { processMessage } from '../../src/agent/loop.js';
import { Session } from '../../src/agent/session.js';
import { CONFIG } from '../../src/config.js';
import { CLAUDE_TOOL_DEFINITIONS } from '../../src/tools/catalog.js';
import { assertValidHistory, collectEvents, failingModel, fakeResponse, fakeTextResponse, scriptedModel } from '../support/fake-model.js';

const lookUpOrder = (orderNumber: string) => fakeResponse([{ tool: 'consultar_pedido', input: { numero_pedido: orderNumber } }]);
const modelEntries = (session: Session) => session.log.filter((entry) => entry.source === 'modelo');

test('respuesta directa: una vuelta, sin herramientas, y el texto queda en el historial', async () => {
  const session = new Session('CLI-001');
  const turn = await processMessage(session, 'hola', scriptedModel([fakeTextResponse('¡Hola! ¿En qué te ayudo?')]));
  assert.deepEqual(turn, { answer: '¡Hola! ¿En qué te ayudo?', iterations: 1, cut: null });
  assert.deepEqual(session.messages, [
    { role: 'user', content: 'hola' },
    { role: 'assistant', content: '¡Hola! ¿En qué te ayudo?' },
  ]);
});

test('envía al modelo la configuración, el system prompt, las 6 herramientas y el historial', async () => {
  const session = new Session('CLI-002');
  const requests: Anthropic.Messages.MessageCreateParamsNonStreaming[] = [];
  const model = {
    async createMessage(request: Anthropic.Messages.MessageCreateParamsNonStreaming) {
      requests.push(structuredClone(request));
      return fakeTextResponse('ok');
    },
  };
  await processMessage(session, 'hola', model);

  const [request] = requests;
  assert.equal(request.model, CONFIG.MODEL);
  assert.equal(request.max_tokens, CONFIG.MAX_OUTPUT_TOKENS);
  assert.match(String(request.system), /atendiendo a Mateo/);
  assert.deepEqual(request.tools, CLAUDE_TOOL_DEFINITIONS);
  assert.deepEqual(request.messages, [{ role: 'user', content: 'hola' }]);
});

test('emite los eventos en orden para un turno con una herramienta', async () => {
  const session = new Session('CLI-001');
  const { emit, types, events } = collectEvents();
  await processMessage(session, 'mi pedido TA-1001', scriptedModel([lookUpOrder('TA-1001'), fakeTextResponse('Está retenido.')]), emit);

  assert.deepEqual(types(), [
    'turn_start',
    'iteration_start',
    'model_response',
    'tool_result',
    'state',
    'iteration_start',
    'model_response',
    'answer',
    'state',
  ]);
  const turnStart = events[0] as Extract<(typeof events)[number], { type: 'turn_start' }>;
  assert.deepEqual(turnStart.detected_orders, ['TA-1001'], 'el pedido del mensaje se marca como visto');
  assert.equal(turnStart.key_source, 'server');
});

test('tope de vueltas: corta, no ejecuta lo pendiente, responde los tool_use y escala', async () => {
  const session = new Session('CLI-001');
  // El modelo pide siempre herramientas distintas (para no disparar la detección de repetición).
  const topics = ['retenciones', 'demoras', 'danos', 'cambios', 'devoluciones', 'compensacion', 'cobros'];
  const model = scriptedModel(topics.map((topic) => fakeResponse([{ tool: 'buscar_politica', input: { tema: topic } }])));
  const { emit, events } = collectEvents();
  const turn = await processMessage(session, 'hola', model, emit);

  assert.equal(turn.cut, 'tope_vueltas');
  assert.equal(model.calls, CONFIG.MAX_ITERATIONS);
  assert.equal(modelEntries(session).length, CONFIG.MAX_ITERATIONS - 1, 'la última no se ejecutó');
  assert.equal(session.escalatedCases[0].origin, 'tope_vueltas');
  assert.match(turn.answer, /CASO-0001/);
  const cut = events.find((event) => event.type === 'cut');
  assert.deepEqual(cut && 'skipped_tools' in cut ? cut.skipped_tools : null, ['buscar_politica']);
  assertValidHistory(session);
});

test('un tope personalizado de 2 vueltas corta en la segunda', async () => {
  const session = new Session('CLI-001', { maxIterations: 2 });
  const model = scriptedModel([
    fakeResponse([{ tool: 'consultar_historial_cliente', input: {} }]),
    fakeResponse([{ tool: 'buscar_politica', input: { tema: 'demoras' } }]),
  ]);
  const turn = await processMessage(session, 'hola', model);
  assert.equal(turn.cut, 'tope_vueltas');
  assert.equal(turn.iterations, 2);
  assertValidHistory(session);
});

test('consultas repetidas: la 2.ª sale de caché y la 3.ª corta el bucle', async () => {
  const session = new Session('CLI-001');
  const turn = await processMessage(session, 'mi pedido TA-1001', scriptedModel([lookUpOrder('TA-1001')]));
  assert.equal(turn.cut, 'repeticion');
  assert.deepEqual(modelEntries(session).map((entry) => entry.from_cache), [false, true, true]);
  assert.deepEqual(modelEntries(session).map((entry) => entry.repeat_count), [1, 2, 3]);
  assertValidHistory(session);
});

test('el conteo de repeticiones se reinicia con cada mensaje del cliente (la caché no)', async () => {
  const session = new Session('CLI-001');
  await processMessage(session, 'mi pedido TA-1001', scriptedModel([lookUpOrder('TA-1001'), fakeTextResponse('ok')]));
  await processMessage(session, 'y de nuevo', scriptedModel([lookUpOrder('TA-1001'), fakeTextResponse('ok')]));
  const [first, second] = modelEntries(session);
  assert.equal(second.repeat_count, 1);
  assert.equal(second.from_cache, true);
  assert.equal(first.from_cache, false);
});

test('presupuesto agotado: corta antes de volver a llamar al modelo', async () => {
  const session = new Session('CLI-001', { tokenBudget: 500 });
  const model = scriptedModel([fakeResponse([{ tool: 'consultar_historial_cliente', input: {} }], { input: 450, output: 100 })]);
  const { emit, events } = collectEvents();
  const turn = await processMessage(session, 'hola', model, emit);
  assert.equal(turn.cut, 'presupuesto');
  assert.equal(model.calls, 1);
  assert.ok(events.some((event) => event.type === 'alert' && event.level === 'critical'));
  assertValidHistory(session);
});

test('la alerta del 80 % del presupuesto se emite una sola vez', async () => {
  const session = new Session('CLI-001', { tokenBudget: 1000 });
  const model = scriptedModel([
    fakeResponse([{ tool: 'consultar_historial_cliente', input: {} }], { input: 800, output: 10 }),
    fakeResponse([{ text: 'listo' }], { input: 50, output: 10 }),
  ]);
  const { emit, events } = collectEvents();
  await processMessage(session, 'hola', model, emit);
  const warnings = events.filter((event) => event.type === 'alert' && event.level === 'warning');
  assert.equal(warnings.length, 1);
  assert.equal(session.budgetWarningSent, true);
});

test('una respuesta truncada (max_tokens) con tool_use no ejecuta nada y guarda solo el texto', async () => {
  const session = new Session('CLI-001');
  const truncated = { ...fakeResponse([{ text: 'Voy a revisar' }, { tool: 'consultar_historial_cliente', input: {} }]), stop_reason: 'max_tokens' };
  const turn = await processMessage(session, 'hola', scriptedModel([truncated as typeof truncated & { stop_reason: 'max_tokens' }]));
  assert.equal(turn.answer, 'Voy a revisar');
  assert.equal(session.log.length, 0);
  assert.equal(session.messages.at(-1)?.content, 'Voy a revisar');
  assertValidHistory(session);
});

test('si el modelo no da texto, se responde con un mensaje de respaldo', async () => {
  const session = new Session('CLI-001');
  const turn = await processMessage(session, 'hola', scriptedModel([fakeTextResponse('   ')]));
  assert.match(turn.answer, /no pude generar una respuesta/);
});

test('si la API falla, el turno se deshace y la sesión queda libre', async () => {
  const session = new Session('CLI-001');
  await processMessage(session, 'primer mensaje', scriptedModel([fakeTextResponse('ok')]));
  await assert.rejects(processMessage(session, 'hola', failingModel('caída')), /caída/);
  assert.equal(session.messages.length, 2, 'queda solo el turno anterior');
  assert.equal(session.busy, false);
});

test('una sesión ocupada rechaza un segundo mensaje simultáneo', async () => {
  const session = new Session('CLI-001');
  let release: () => void = () => {};
  const slowModel = {
    createMessage: () =>
      new Promise<ReturnType<typeof fakeTextResponse>>((resolve) => {
        release = () => resolve(fakeTextResponse('ok'));
      }),
  };
  const first = processMessage(session, 'uno', slowModel);
  await assert.rejects(processMessage(session, 'dos', slowModel), /ya está procesando/);
  release();
  await first;
  assert.equal(session.busy, false);
});

test('beforeIteration: el bucle espera antes de cada nueva llamada al modelo (modo paso a paso)', async () => {
  const session = new Session('CLI-001');
  const model = scriptedModel([lookUpOrder('TA-1001'), lookUpOrder('TA-1001'), fakeTextResponse('Listo.')]);
  const waits: number[] = [];
  let release: () => void = () => {};
  const turnPromise = processMessage(session, 'Mi pedido TA-1001', model, undefined, {
    beforeIteration: (iteration) => {
      waits.push(iteration);
      return new Promise<void>((resolve) => (release = resolve));
    },
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(waits, [2], 'la vuelta 1 no espera; la 2 sí');
  assert.equal(model.calls, 1, 'no llama al modelo mientras espera');
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(waits, [2, 3]);
  assert.equal(model.calls, 2);
  release();
  const turn = await turnPromise;
  assert.deepEqual(turn, { answer: 'Listo.', iterations: 3, cut: null });
});

// ---------- Cancelar un turno ----------

test('cancelar a mitad de la llamada al modelo deshace el turno, libera la sesión y le pasa la señal al modelo', async () => {
  const session = new Session('CLI-001');
  const controller = new AbortController();
  let receivedSignal: AbortSignal | undefined;
  const model = {
    createMessage: (_request: unknown, options?: { signal?: AbortSignal }) => {
      receivedSignal = options?.signal;
      return new Promise<never>(() => {}); // nunca responde: solo la cancelación lo termina
    },
  };
  const turn = processMessage(session, 'hola', model, undefined, { signal: controller.signal });
  controller.abort();
  await assert.rejects(turn, /Turno cancelado/);
  assert.equal(receivedSignal, controller.signal, 'el SDK recibe la señal para cortar la petición de red');
  assert.equal(session.messages.length, 0);
  assert.equal(session.busy, false);
});

test('cancelar mientras el agente espera en paso a paso corta sin volver a llamar al modelo', async () => {
  const session = new Session('CLI-001');
  const controller = new AbortController();
  const model = scriptedModel([lookUpOrder('TA-1001'), fakeTextResponse('listo')]);
  const turn = processMessage(session, 'mi pedido TA-1001', model, undefined, {
    signal: controller.signal,
    beforeIteration: () => new Promise<void>(() => {}), // la persona nunca pulsa "Siguiente"
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  controller.abort();
  await assert.rejects(turn, /Turno cancelado/);
  assert.equal(model.calls, 1, 'la vuelta 2 no se pidió');
  assert.equal(session.messages.length, 0);
});

test('una señal ya cancelada no llega a llamar al modelo', async () => {
  const session = new Session('CLI-001');
  const model = scriptedModel([fakeTextResponse('hola')]);
  await assert.rejects(processMessage(session, 'hola', model, undefined, { signal: AbortSignal.abort() }), /Turno cancelado/);
  assert.equal(model.calls, 0);
  assert.equal(session.busy, false);
});

// ---------- Respuestas raras del modelo ----------

/** Respuesta con forma libre, para simular lo que la API nunca debería mandar. */
const rawResponse = (fields: Record<string, unknown>) =>
  ({ id: 'msg_raro', type: 'message', role: 'assistant', model: 'falso', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 }, ...fields }) as never;

test('si la API no informa el consumo, el presupuesto se da por agotado: el control no falla abierto', async () => {
  const session = new Session('CLI-001', { tokenBudget: 1000 });
  const withoutUsage = rawResponse({
    content: [{ type: 'tool_use', id: 'toolu_sin_usage', name: 'consultar_historial_cliente', input: {} }],
    stop_reason: 'tool_use',
    usage: {},
  });
  const model = scriptedModel([withoutUsage, fakeTextResponse('no debería llegar aquí')]);
  const { events, emit } = collectEvents();

  const turn = await processMessage(session, 'hola', model, emit);
  assert.equal(turn.cut, 'presupuesto');
  assert.equal(model.calls, 1, 'no se vuelve a llamar al modelo sin saber cuánto se gastó');
  assert.ok(Number.isFinite(session.tokensUsed), 'el contador nunca queda en NaN');
  assert.ok(events.some((event) => event.type === 'alert' && /no informó el consumo/.test(event.message)));
  assertValidHistory(session);
});

test('un stop_reason desconocido o una respuesta vacía terminan en una respuesta, no en un error', async () => {
  for (const stopReason of ['refusal', 'pause_turn', 'algo_nuevo', null]) {
    const session = new Session('CLI-001');
    const turn = await processMessage(session, 'hola', scriptedModel([rawResponse({ content: [], stop_reason: stopReason })]));
    assert.equal(turn.cut, null, String(stopReason));
    assert.match(turn.answer, /no pude generar una respuesta/, String(stopReason));
    assertValidHistory(session);
  }
});

test('una respuesta cortada por max_tokens a mitad de un tool_use no ejecuta la herramienta', async () => {
  const session = new Session('CLI-001');
  const truncated = rawResponse({
    content: [
      { type: 'text', text: 'Voy a revisar' },
      { type: 'tool_use', id: 'toolu_a_medias', name: 'escalar_a_humano', input: { resumen: 'a medias' } },
    ],
    stop_reason: 'max_tokens',
  });
  const turn = await processMessage(session, 'hola', scriptedModel([truncated]));
  assert.equal(turn.answer, 'Voy a revisar');
  assert.equal(session.escalatedCases.length, 0);
  assert.equal(modelEntries(session).length, 0);
  assertValidHistory(session);
});

test('argumentos que no son un objeto y nombres de herramienta peligrosos se rechazan sin romper el turno', async () => {
  const session = new Session('CLI-001');
  const weird = rawResponse({
    content: [
      { type: 'tool_use', id: 'toolu_1', name: 'consultar_pedido', input: 'TA-1001' },
      { type: 'tool_use', id: 'toolu_2', name: 'consultar_envio', input: null },
      { type: 'tool_use', id: 'toolu_3', name: 'buscar_politica', input: ['daños'] },
      { type: 'tool_use', id: 'toolu_4', name: '__proto__', input: {} },
      { type: 'tool_use', id: 'toolu_5', name: 'constructor', input: {} },
      { type: 'tool_use', id: 'toolu_6', name: 'toString', input: { __proto__: { cliente_id: 'CLI-002' } } },
    ],
    stop_reason: 'tool_use',
  });
  const turn = await processMessage(session, 'mi pedido TA-1001', scriptedModel([weird, fakeTextResponse('listo')]));
  assert.equal(turn.answer, 'listo');
  assert.deepEqual(
    modelEntries(session).map((entry) => entry.validation),
    ['argumentos_invalidos', 'argumentos_invalidos', 'argumentos_invalidos', 'herramienta_inexistente', 'herramienta_inexistente', 'herramienta_inexistente'],
  );
  assert.equal(session.lookedUpOrderTotals.size, 0, 'ninguna llamada inválida consultó datos');
  assertValidHistory(session);
});
