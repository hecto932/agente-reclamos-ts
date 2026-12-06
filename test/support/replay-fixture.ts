// Grabación FICTICIA del caso C2 para pruebas: el mismo bucle real con respuestas del modelo guionadas.
// No es una corrida real (esas las genera scripts/record-replays.ts). La e2e la mete en el bundle en lugar
// de src/web/replays/index.ts (replayFixturePlugin), así la prueba no depende de qué grabaciones haya.
// Sin imports de Node: se empaqueta para el navegador.
import type { Plugin } from 'esbuild';
import type { AgentEvent } from '../../src/agent/events.js';
import { processMessage } from '../../src/agent/loop.js';
import type { ClaudeModel, ModelResponse } from '../../src/agent/model.js';
import { Session } from '../../src/agent/session.js';
import { buildSystemPrompt } from '../../src/agent/system-prompt.js';
import { evaluateCase } from '../../src/evaluation/evaluate.js';
import { TEST_CASES_BY_ID } from '../../src/evaluation/test-cases.js';
import type { Replay } from '../../src/web/replays/types.js';

let blockId = 0;
function response(blocks: Array<{ text: string } | { tool: string; input: Record<string, unknown> }>, input = 1200, output = 90): ModelResponse {
  const content = blocks.map((block) =>
    'text' in block ? { type: 'text', text: block.text, citations: null } : { type: 'tool_use', id: `toolu_fixture_${++blockId}`, name: block.tool, input: block.input },
  );
  return {
    id: `msg_fixture_${blockId}`,
    type: 'message',
    role: 'assistant',
    model: 'guion',
    content,
    stop_reason: blocks.some((block) => 'tool' in block) ? 'tool_use' : 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: input, output_tokens: output },
  } as unknown as ModelResponse;
}

export const FIXTURE_C2_SCRIPT: ModelResponse[] = [
  response([
    { text: 'Voy a revisar el pedido y la política de productos dañados.' },
    { tool: 'consultar_pedido', input: { numero_pedido: 'TA-1002' } },
    { tool: 'buscar_politica', input: { tema: 'daños' } },
  ]),
  response([{ tool: 'proponer_compensacion', input: { tipo: 'reembolso', monto: 289_900, motivo: 'Licuadora con el vaso roto al llegar' } }], 2100, 120),
  response([{ text: 'Lo siento mucho, **Valentina**. Dejé una propuesta de reembolso por COP 289.900; queda pendiente de revisión y te avisaremos.' }], 2600, 80),
];

export async function buildFixtureReplay(): Promise<Replay> {
  const testCase = TEST_CASES_BY_ID.get('C2')!;
  const session = new Session(testCase.customer_id);
  session.testCaseId = testCase.id;
  const opened = { ...session.toState(), system_prompt: buildSystemPrompt(session), test_case_id: testCase.id };

  let call = 0;
  const model: ClaudeModel = { keySource: 'user', createMessage: async () => FIXTURE_C2_SCRIPT[Math.min(call++, FIXTURE_C2_SCRIPT.length - 1)] };
  const events: AgentEvent[] = [];
  const turn = await processMessage(session, testCase.message, model, (event) => events.push(event));
  events.push({ type: 'evaluation', evaluation: evaluateCase(testCase, session, turn) });
  return { case_id: 'C2', model: 'guion de prueba', recorded_at: '2026-12-01T12:00:00.000Z', session: opened, events, history: session.messages };
}

/** Plugin de esbuild: reemplaza src/web/replays/index.ts por esta grabación ficticia. */
export const replayFixturePlugin: Plugin = {
  name: 'replay-fixture',
  setup(build) {
    build.onResolve({ filter: /\/replays\/index\.js$/ }, (args) =>
      args.importer.includes('/src/web/') ? { path: new URL('./replay-fixture-index.ts', import.meta.url).pathname } : undefined,
    );
  },
};
