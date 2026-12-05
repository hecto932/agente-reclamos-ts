// Helpers compartidos por las pruebas: respuestas falsas del modelo (no usan la API ni gastan tokens).
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import type { AgentEvent } from '../../src/agent/events.js';
import type { ClaudeModel, ModelResponse } from '../../src/agent/model.js';
import type { Session } from '../../src/agent/session.js';

export type FakeBlock = { text: string } | { tool: string; input: Record<string, unknown> };

let nextBlockId = 0;

/** Arma una respuesta del modelo con bloques de texto y/o tool_use. */
export function fakeResponse(blocks: FakeBlock[], usage = { input: 100, output: 20 }): ModelResponse {
  const content = blocks.map((block) =>
    'text' in block
      ? { type: 'text', text: block.text, citations: null }
      : { type: 'tool_use', id: `toolu_${++nextBlockId}`, name: block.tool, input: block.input },
  );
  const usesTools = blocks.some((block) => 'tool' in block);
  return {
    id: `msg_${nextBlockId}`,
    type: 'message',
    role: 'assistant',
    model: 'falso',
    content,
    stop_reason: usesTools ? 'tool_use' : 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: usage.input, output_tokens: usage.output },
  } as unknown as Anthropic.Messages.Message;
}

export const fakeTextResponse = (text: string) => fakeResponse([{ text }], { input: 10, output: 5 });

/** Modelo que devuelve un guion de respuestas, una por vuelta (repite la última si se acaba). */
export function scriptedModel(script: ModelResponse[]): ClaudeModel & { calls: number } {
  const model = {
    calls: 0,
    async createMessage() {
      const response = script[Math.min(model.calls, script.length - 1)];
      model.calls++;
      return response;
    },
  };
  return model;
}

/** Modelo que siempre falla (para probar el rollback del turno). */
export function failingModel(message = 'caída de la API'): ClaudeModel {
  return { createMessage: async () => Promise.reject(new Error(message)) };
}

/** Junta los eventos que emite el bucle. */
export function collectEvents() {
  const events: AgentEvent[] = [];
  return { events, emit: (event: AgentEvent) => events.push(event), types: () => events.map((event) => event.type) };
}

/** El historial debe alternar roles y cada tool_use debe tener su tool_result. */
export function assertValidHistory(session: Session): void {
  const { messages } = session;
  for (let index = 1; index < messages.length; index++) {
    assert.notEqual(messages[index].role, messages[index - 1].role, `roles repetidos en ${index}`);
  }
  messages.forEach((message, index) => {
    if (message.role !== 'assistant' || typeof message.content === 'string') return;
    const toolUseIds = message.content.filter((block) => block.type === 'tool_use').map((block) => (block as { id: string }).id);
    if (!toolUseIds.length) return;
    const next = messages[index + 1];
    assert.ok(next && Array.isArray(next.content), 'falta el mensaje con tool_result');
    const answeredIds = (next.content as { type: string; tool_use_id?: string }[])
      .filter((block) => block.type === 'tool_result')
      .map((block) => block.tool_use_id);
    assert.deepEqual(answeredIds.sort(), toolUseIds.sort());
  });
}
