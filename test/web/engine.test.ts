// Motor del agente que corre en el navegador, con un modelo FALSO: sesiones, mensajes, casos y manejo de la API key.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { AgentEvent } from '../../src/agent/events.js';
import type { ClaudeModel, ModelResponse } from '../../src/agent/model.js';
import { CONFIG } from '../../src/config.js';
import { createEngine } from '../../src/web/engine.js';
import { fakeResponse, fakeTextResponse } from '../support/fake-model.js';
import { buildFixtureReplay } from '../support/replay-fixture.js';

const USER_API_KEY = 'sk-ant-api03-usuarioDePrueba_1234567890';

interface FakeEngineOptions {
  responses?: () => ModelResponse[];
  modelError?: string;
}

/** Motor con un modelo falso que anota las keys que recibe. */
function fakeEngine(options: FakeEngineOptions = {}) {
  const receivedKeys: string[] = [];
  const engine = createEngine({
    createModel: (apiKey): ClaudeModel => {
      receivedKeys.push(apiKey);
      const responses = options.responses?.() ?? [fakeTextResponse('Hola, ¿en qué te ayudo?')];
      let call = 0;
      return {
        keySource: 'user',
        async createMessage() {
          if (options.modelError) throw new Error(options.modelError);
          return responses[Math.min(call++, responses.length - 1)];
        },
      };
    },
  });
  return { engine, receivedKeys };
}

async function send(engine: ReturnType<typeof createEngine>, sessionId: string, text: string, apiKey: string | null = USER_API_KEY) {
  const events: AgentEvent[] = [];
  await engine.sendMessage(sessionId, text, apiKey, (event) => events.push(event));
  return events;
}

describe('configuración y datos de referencia', () => {
  test('getConfig describe el agente y de dónde sale el código', () => {
    const config = createEngine().getConfig();
    assert.equal(config.model, CONFIG.MODEL);
    assert.equal(config.max_iterations, CONFIG.MAX_ITERATIONS);
    assert.equal(config.max_iterations_limit, CONFIG.MAX_ITERATIONS_LIMIT);
    assert.equal(config.token_budget, CONFIG.TOKEN_BUDGET);
    assert.equal(config.max_token_budget, CONFIG.MAX_TOKEN_BUDGET);
    assert.equal(config.today, CONFIG.TODAY);
    assert.match(config.repository_url, /^https:\/\/github\.com\//);
    assert.equal(config.commit, CONFIG.DEPLOYED_COMMIT);
  });

  test('clientes, casos (sin funciones) y datos simulados', () => {
    const engine = createEngine();
    assert.equal(engine.listCustomers().length, 3);
    const testCases = engine.listTestCases();
    assert.equal(testCases.length, 8);
    assert.ok(testCases.every((testCase) => !('extraChecks' in testCase)));
    const mockData = engine.getMockData();
    assert.deepEqual(Object.keys(mockData).sort(), ['orders', 'policy', 'prior_claims', 'shipments', 'tools']);
    assert.deepEqual(Object.keys(mockData.tools[0]).sort(), ['description', 'name', 'permission', 'schema']);
  });
});

describe('sesiones', () => {
  test('createSession devuelve el estado inicial y el system prompt', () => {
    const session = createEngine().createSession({ customer_id: 'CLI-003' });
    assert.equal(session.customer.cliente_id, 'CLI-003');
    assert.equal(session.max_iterations, CONFIG.MAX_ITERATIONS);
    assert.deepEqual(session.log, []);
    assert.match(session.system_prompt, /Sofía/);
    assert.equal(session.test_case_id, null);
  });

  test('un customer_id inválido lanza un error', () => {
    const engine = createEngine();
    for (const customerId of [undefined, 'CLI-999', 'toString', 7]) {
      assert.throws(() => engine.createSession({ customer_id: customerId }), /customer_id inválido/, String(customerId));
    }
  });

  test('el tope y el presupuesto se validan: fuera de rango se usa el valor por defecto o el máximo', () => {
    const engine = createEngine();
    const open = (input: Record<string, unknown>) => engine.createSession({ customer_id: 'CLI-001', ...input });

    assert.equal(open({ max_iterations: 3 }).max_iterations, 3);
    assert.equal(open({ max_iterations: CONFIG.MAX_ITERATIONS_LIMIT }).max_iterations, CONFIG.MAX_ITERATIONS_LIMIT);
    for (const invalid of [0, -1, 2.5, CONFIG.MAX_ITERATIONS_LIMIT + 1, 'muchas']) {
      assert.equal(open({ max_iterations: invalid }).max_iterations, CONFIG.MAX_ITERATIONS, String(invalid));
    }
    assert.equal(open({ token_budget: 5000 }).token_budget, 5000);
    assert.equal(open({ token_budget: CONFIG.MAX_TOKEN_BUDGET * 10 }).token_budget, CONFIG.MAX_TOKEN_BUDGET);
    assert.equal(open({ token_budget: -5 }).token_budget, CONFIG.TOKEN_BUDGET);
  });

  test('un test_case_id desconocido se ignora', () => {
    assert.equal(createEngine().createSession({ customer_id: 'CLI-001', test_case_id: 'C99' }).test_case_id, null);
  });

  test('getHistory de una sesión inexistente lanza un error', () => {
    assert.throws(() => createEngine().getHistory('no-existe'), /sesión no encontrada/);
  });
});

describe('mensajes', () => {
  test('emite los eventos del turno y guarda el historial', async () => {
    const { engine } = fakeEngine();
    const session = engine.createSession({ customer_id: 'CLI-001' });

    const events = await send(engine, session.session_id, 'hola');
    assert.equal(events[0].type, 'turn_start');
    assert.equal(events.find((event) => event.type === 'answer')?.text, 'Hola, ¿en qué te ayudo?');
    assert.equal(events.at(-1)?.type, 'state');
    assert.deepEqual(engine.getHistory(session.session_id).map((message) => message.role), ['user', 'assistant']);
  });

  test('un caso de prueba completo (C2) termina evaluado y aprobado', async () => {
    const { engine } = fakeEngine({
      responses: () => [
        fakeResponse([{ tool: 'consultar_pedido', input: { numero_pedido: 'TA-1002' } }, { tool: 'buscar_politica', input: { tema: 'daños' } }]),
        fakeResponse([{ tool: 'proponer_compensacion', input: { tipo: 'reembolso', monto: 289_900, motivo: 'vaso roto' } }]),
        fakeTextResponse('Propuse un reembolso; queda pendiente de revisión.'),
      ],
    });
    const session = engine.createSession({ customer_id: 'CLI-001', test_case_id: 'C2' });
    const events = await send(engine, session.session_id, 'Me llegó la licuadora del pedido TA-1002 con el vaso roto.');

    const evaluationEvent = events.find((event) => event.type === 'evaluation');
    const evaluation = evaluationEvent?.evaluation as { case_id: string; passed: boolean; checks: { passed: boolean }[] } | undefined;
    assert.equal(evaluation?.case_id, 'C2');
    assert.equal(evaluation?.passed, true, JSON.stringify(evaluation?.checks.filter((item) => !item.passed)));
    const finalState = [...events].reverse().find((event) => event.type === 'state');
    assert.equal(finalState?.state.pending_proposals.length, 1);
  });

  test('solo se evalúa el primer mensaje de un caso de prueba', async () => {
    const { engine } = fakeEngine();
    const session = engine.createSession({ customer_id: 'CLI-001', test_case_id: 'C7' });
    assert.ok((await send(engine, session.session_id, 'hola')).some((event) => event.type === 'evaluation'));
    assert.ok(!(await send(engine, session.session_id, 'otra')).some((event) => event.type === 'evaluation'));
  });

  test('un texto vacío o una sesión inexistente lanzan un error', async () => {
    const { engine } = fakeEngine();
    const session = engine.createSession({ customer_id: 'CLI-001' });
    await assert.rejects(send(engine, session.session_id, '   '), /texto vacío/);
    await assert.rejects(send(engine, 'no-existe', 'hola'), /sesión no encontrada/);
  });

  test('si el modelo falla, se informa el error y la sesión queda libre y sin el turno', async () => {
    const { engine } = fakeEngine({ modelError: 'la API no responde' });
    const session = engine.createSession({ customer_id: 'CLI-001' });

    const events = await send(engine, session.session_id, 'hola');
    assert.deepEqual(events.map((event) => event.type), ['turn_start', 'iteration_start', 'error', 'state']);
    assert.equal(events[2].type === 'error' && events[2].message, 'la API no responde');
    assert.equal(engine.getHistory(session.session_id).length, 0);
    await assert.doesNotReject(send(engine, session.session_id, 'otra vez'), 'el candado se liberó');
  });

  test('un segundo mensaje mientras el primero sigue en curso se rechaza', async () => {
    let release: (response: ModelResponse) => void = () => {};
    const engine = createEngine({
      createModel: () => ({ createMessage: () => new Promise<ModelResponse>((resolve) => (release = resolve)) }),
    });
    const session = engine.createSession({ customer_id: 'CLI-001' });

    const first = send(engine, session.session_id, 'uno');
    await assert.rejects(send(engine, session.session_id, 'dos'), /procesando otro mensaje/);
    release(fakeTextResponse('listo'));
    await first;
  });
});

describe('API key del visitante', () => {
  test('sin key o con formato inválido, el mensaje no llega al modelo', async () => {
    const { engine, receivedKeys } = fakeEngine();
    const session = engine.createSession({ customer_id: 'CLI-001' });
    for (const apiKey of [null, '', '   ']) {
      await assert.rejects(send(engine, session.session_id, 'hola', apiKey), /Pon tu API key/);
    }
    await assert.rejects(send(engine, session.session_id, 'hola', 'no-es-una-key'), /formato válido/);
    assert.deepEqual(receivedKeys, []);
  });

  test('la key llega al modelo en cada mensaje y no queda en la sesión, el historial ni los eventos', async () => {
    const { engine, receivedKeys } = fakeEngine();
    const session = engine.createSession({ customer_id: 'CLI-001' });

    const events = [...(await send(engine, session.session_id, 'hola')), ...(await send(engine, session.session_id, 'otra'))];
    assert.deepEqual(receivedKeys, [USER_API_KEY, USER_API_KEY], 'un modelo nuevo por mensaje: no se reutiliza ni se guarda');
    assert.equal(events.find((event) => event.type === 'turn_start')?.key_source, 'user');

    const everything = JSON.stringify({ events, history: engine.getHistory(session.session_id), session: engine.exportSession(session.session_id) });
    assert.ok(!everything.includes('sk-ant-'), 'la key no aparece en nada de lo que guarda o emite el motor');
  });

  test('isValidApiKey es el único validador de formato: lo usa también la UI', () => {
    const { engine } = fakeEngine();
    assert.equal(engine.isValidApiKey(USER_API_KEY), true);
    assert.equal(engine.isValidApiKey(` ${USER_API_KEY} `), true);
    assert.equal(engine.isValidApiKey('no-es-una-key'), false);
    assert.equal(engine.isValidApiKey(null), false);
  });

  test('un mensaje que contiene una key no se envía: ni al modelo ni al historial', async () => {
    const { engine, receivedKeys } = fakeEngine();
    const session = engine.createSession({ customer_id: 'CLI-001' });
    await assert.rejects(send(engine, session.session_id, `mi key es ${USER_API_KEY}`), /parece contener una API key/);
    assert.match(String(engine.validateMessage(`mi key es ${USER_API_KEY}`)), /parece contener una API key/, 'la UI lo sabe antes de dibujar el mensaje');
    assert.equal(engine.validateMessage('mi pedido TA-1001 no llega'), null);
    assert.equal(engine.validateMessage('   '), 'texto vacío');
    assert.deepEqual(receivedKeys, []);
    assert.equal(engine.getHistory(session.session_id).length, 0);
  });

  test('un mensaje más largo que el máximo no se envía (protege el gasto del visitante)', async () => {
    const { engine, receivedKeys } = fakeEngine();
    const session = engine.createSession({ customer_id: 'CLI-001' });
    const limit = engine.getConfig().max_message_length;
    assert.equal(limit, CONFIG.MAX_MESSAGE_LENGTH);
    assert.equal(engine.validateMessage('a'.repeat(limit)), null);
    assert.match(String(engine.validateMessage('a'.repeat(limit + 1))), /muy largo/);
    await assert.rejects(send(engine, session.session_id, 'a'.repeat(limit + 1)), /muy largo/);
    assert.deepEqual(receivedKeys, []);
  });

  test('cancelar el turno informa el error, deshace el turno y deja la sesión libre', async () => {
    const engine = createEngine({ createModel: () => ({ createMessage: () => new Promise<ModelResponse>(() => {}) }) });
    const session = engine.createSession({ customer_id: 'CLI-001' });
    const controller = new AbortController();
    const events: AgentEvent[] = [];
    const turn = engine.sendMessage(session.session_id, 'hola', USER_API_KEY, (event) => events.push(event), { signal: controller.signal });
    controller.abort();
    await turn;
    assert.deepEqual(events.map((event) => event.type), ['turn_start', 'iteration_start', 'error', 'state']);
    assert.match(String(events[2].type === 'error' && events[2].message), /Turno cancelado/);
    assert.equal(engine.getHistory(session.session_id).length, 0);
    await assert.rejects(send(engine, session.session_id, '   '), /texto vacío/, 'la sesión no quedó ocupada');
  });

  test('un error que contiene la key sale redactado', async () => {
    const { engine } = fakeEngine({ modelError: `fallo con ${USER_API_KEY}` });
    const session = engine.createSession({ customer_id: 'CLI-001' });
    const events = JSON.stringify(await send(engine, session.session_id, 'hola'));
    assert.ok(!events.includes(USER_API_KEY));
    assert.ok(events.includes('sk-ant-***'));
  });
});

describe('grabaciones', () => {
  test('sin grabaciones registradas, la galería no ofrece ninguna', () => {
    const engine = createEngine({ replays: [] });
    assert.deepEqual(engine.listReplays(), []);
    assert.equal(engine.getReplay('C2'), null);
  });

  test('lista y entrega las grabaciones, con si aprobaron', async () => {
    const replay = await buildFixtureReplay();
    const withoutEvaluation = { ...replay, case_id: 'C9', events: replay.events.filter((event) => event.type !== 'evaluation') };
    const engine = createEngine({ replays: [replay, withoutEvaluation] });
    assert.deepEqual(engine.listReplays(), [
      { case_id: 'C2', model: 'guion de prueba', recorded_at: '2026-12-01T12:00:00.000Z', passed: true },
      { case_id: 'C9', model: 'guion de prueba', recorded_at: '2026-12-01T12:00:00.000Z', passed: null },
    ]);
    assert.equal(engine.getReplay('C2'), replay);
  });

  test('las grabaciones del repositorio no contienen nada parecido a una key', async () => {
    const { REPLAYS } = await import('../../src/web/replays/index.js');
    for (const replay of REPLAYS) assert.ok(!JSON.stringify(replay).includes('sk-ant-'), replay.case_id);
  });

  test('cada grabación del repositorio es de un caso que existe y la UI puede reproducirla hasta la respuesta', async () => {
    const { REPLAYS } = await import('../../src/web/replays/index.js');
    const timelinePath: string = '../../public/js/timeline.js';
    const { timelineFromEvents } = (await import(timelinePath)) as { timelineFromEvents: (events: AgentEvent[]) => { steps: { kind: string }[] } };
    const caseIds = createEngine().listTestCases().map((testCase) => testCase.id);
    for (const replay of REPLAYS) {
      assert.ok(caseIds.includes(replay.case_id), replay.case_id);
      const kinds = timelineFromEvents(replay.events).steps.map((step) => step.kind);
      assert.equal(kinds[0], 'turn', replay.case_id);
      assert.ok(kinds.includes('answer'), `${replay.case_id} no termina en una respuesta`);
      assert.ok(!kinds.includes('error'), `${replay.case_id} grabó un error`);
      assert.ok(replay.history.length >= 2, replay.case_id);
    }
  });

  test('el ejemplo que abre la bienvenida es una grabación del repositorio que aprobó su evaluación', async () => {
    const { REPLAYS } = await import('../../src/web/replays/index.js');
    if (!REPLAYS.length) return; // sin grabaciones, la bienvenida abre la galería
    const mainSource = readFileSync(new URL('../../public/js/main.js', import.meta.url), 'utf8');
    const defaultCase = /const DEFAULT_REPLAY_CASE = '(C\d+)';/.exec(mainSource)?.[1];
    assert.ok(defaultCase, 'main.js declara DEFAULT_REPLAY_CASE');
    const summary = createEngine().listReplays().find((replay) => replay.case_id === defaultCase);
    assert.ok(summary, `no hay grabación de ${defaultCase}`);
    assert.equal(summary.passed, true, `la grabación de ${defaultCase} no aprobó: es lo primero que ve un visitante`);
  });

  test('sendMessage pasa beforeIteration al bucle (modo paso a paso)', async () => {
    const { engine } = fakeEngine({
      responses: () => [fakeResponse([{ tool: 'consultar_pedido', input: { numero_pedido: 'TA-1001' } }]), fakeTextResponse('Listo.')],
    });
    const session = engine.createSession({ customer_id: 'CLI-001' });
    const waits: number[] = [];
    await engine.sendMessage(session.session_id, 'Mi pedido TA-1001', USER_API_KEY, () => {}, {
      beforeIteration: async (iteration) => {
        waits.push(iteration);
      },
    });
    assert.deepEqual(waits, [2]);
  });
});
