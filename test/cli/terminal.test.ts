// Impresión del flujo en la terminal y arranque del modelo de las CLIs.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { AgentEvent, LogEntry } from '../../src/agent/events.js';
import { colors, createModelOrExit, printEvent, sanitizeForTerminal } from '../../src/cli/terminal.js';

const stripAnsi = (text: string) => text.replace(/\x1b\[\d+m/g, '');

/** Imprime un evento y devuelve lo que salió por consola, sin colores. */
function printed(context: TestContext, event: AgentEvent): string {
  const log = context.mock.method(console, 'log', () => {});
  printEvent(event);
  const output = log.mock.calls.map((call) => stripAnsi(String(call.arguments[0]))).join('\n');
  log.mock.restore();
  return output;
}

const entry: LogEntry = {
  seq: 1,
  timestamp: '2026-12-01T00:00:00.000Z',
  session_id: 's1',
  iteration: 1,
  tool: 'consultar_pedido',
  permission: 'read',
  args: { numero_pedido: 'TA-1001' },
  validation: 'ok',
  from_cache: true,
  repeat_count: 2,
  result_summary: '{"estado":"retenido"}',
  duration_ms: 0.4,
  tokens_total: 120,
  source: 'modelo',
};

test('colors envuelve el texto en códigos ANSI y los cierra', () => {
  assert.equal(colors.red('x'), '\x1b[31mx\x1b[0m');
  assert.equal(stripAnsi(colors.bold('hola')), 'hola');
});

test('sanitizeForTerminal quita secuencias de escape (C0, DEL y C1) y deja \\n, \\t y el texto', () => {
  assert.equal(sanitizeForTerminal('a\x1b[2Jb\x9b31mc\x07d\x7fe\u0085f'), 'a[2Jb31mcdef');
  assert.equal(sanitizeForTerminal('línea 1\n\tlínea 2 ñ €'), 'línea 1\n\tlínea 2 ñ €');
});

test('printEvent no deja pasar secuencias de escape del modelo, pero sí sus propios colores', (context) => {
  const log = context.mock.method(console, 'log', () => {});
  printEvent({ type: 'error', message: 'falla\x1b]0;titulo falso\x07 \x9b2J' });
  printEvent({ type: 'tool_result', iteration: 1, entry: { ...entry, tool: 'x\x1b[2J', result_summary: '"\x9b31m"' }, result: {}, is_error: false });
  const raw = log.mock.calls.map((call) => String(call.arguments[0])).join('\n');
  log.mock.restore();
  assert.ok(!raw.includes('\x1b]') && !raw.includes('\x1b[2J') && !raw.includes('\x9b') && !raw.includes('\x07'));
  assert.ok(raw.includes('\x1b[31m'), 'los colores propios se mantienen');
});

test('printEvent muestra cada evento con sus datos clave', (context) => {
  assert.match(printed(context, { type: 'turn_start', text: 'hola', detected_orders: ['TA-1001'], max_iterations: 6, key_source: 'server' }), /pedidos detectados en el mensaje: TA-1001 · tope 6/);
  assert.match(printed(context, { type: 'turn_start', text: 'hola', detected_orders: [], max_iterations: 6, key_source: 'server' }), /ninguno/);
  assert.match(printed(context, { type: 'iteration_start', iteration: 2, max_iterations: 6 }), /vuelta 2\/6 · DECIDIR/);
  assert.match(printed(context, { type: 'tool_result', iteration: 1, entry, result: {}, is_error: false }), /EJECUTAR consultar_pedido → ok \[caché\] \{"estado":"retenido"\}/);
  assert.match(printed(context, { type: 'alert', level: 'critical', message: 'presupuesto agotado' }), /! presupuesto agotado/);
  assert.match(printed(context, { type: 'cut', reason: 'repeticion', iteration: 3, case_id: 'CASO-0001', skipped_tools: [] }), /CORTE por repeticion en la vuelta 3 → escalado como CASO-0001/);
  assert.match(printed(context, { type: 'answer', text: 'hola', iterations: 2, cut: null }), /respuesta \(2 vuelta\(s\)\)/);
  assert.match(printed(context, { type: 'error', message: 'falló' }), /error: falló/);
});

test('printEvent resume lo que pide el modelo y su texto intermedio', (context) => {
  const output = printed(context, {
    type: 'model_response',
    iteration: 1,
    stop_reason: 'tool_use',
    text: 'Voy a revisar\nel pedido',
    requested_tools: [{ id: 't1', name: 'consultar_pedido', input: { numero_pedido: 'TA-1001' } }],
    input_tokens: 100,
    output_tokens: 20,
    tokens_used: 120,
    token_budget: 60_000,
    duration_ms: 812,
  });
  assert.match(output, /stop_reason=tool_use · 812 ms · tokens \+100\/20 \(total 120\/60000\)/);
  assert.match(output, /piensa: Voy a revisar el pedido/);
  assert.match(output, /pide: consultar_pedido\(\{"numero_pedido":"TA-1001"\}\)/);
});

test('printEvent no imprime nada para eventos solo de la UI (state, evaluation)', (context) => {
  assert.equal(printed(context, { type: 'evaluation', evaluation: {} }), '');
});

test('createModelOrExit termina con código 1 y un mensaje claro si falta la key', (context) => {
  const original = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  context.after(() => {
    if (original !== undefined) process.env.ANTHROPIC_API_KEY = original;
  });
  const errorLog = context.mock.method(console, 'error', () => {});
  context.mock.method(process, 'exit', (code?: number) => {
    throw new Error(`exit ${code}`);
  });

  assert.throws(() => createModelOrExit(), /exit 1/);
  assert.match(stripAnsi(String(errorLog.mock.calls[0].arguments[0])), /Falta ANTHROPIC_API_KEY/);
});
