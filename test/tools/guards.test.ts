// Pruebas de los controles puros (sección 5).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Session } from '../../src/agent/session.js';
import { appendLogEntry } from '../../src/tools/executor.js';
import {
  buildCallKey,
  buildSystemSummary,
  extractOrderNumbers,
  markOrdersAsSeen,
  normalizeOrderNumber,
  normalizeText,
  summarizeResult,
  validateSchema,
  type SimpleSchema,
} from '../../src/tools/guards.js';

test('la clave de una llamada no depende del orden de los argumentos', () => {
  assert.equal(buildCallKey('x', { b: 1, a: 2, Z: 3 }), buildCallKey('x', { Z: 3, a: 2, b: 1 }));
  assert.equal(buildCallKey('x', { b: 1, a: 2 }), 'x:{"a":2,"b":1}');
});

test('normalizeText quita acentos y la tilde de la ñ', () => {
  assert.equal(normalizeText('  Daños '), 'danos');
  assert.equal(normalizeText('Compensación'), 'compensacion');
});

test('validateSchema rechaza campos extra, faltantes, tipos y enums inválidos', () => {
  const schema: SimpleSchema = {
    type: 'object',
    properties: { tipo: { type: 'string', enum: ['cupon', 'reembolso'] }, monto: { type: 'number' } },
    required: ['tipo', 'monto'],
    additionalProperties: false,
  };
  assert.equal(validateSchema(schema, { tipo: 'cupon', monto: 10 }), null);
  assert.match(validateSchema(schema, [])!, /objeto/);
  assert.match(validateSchema(schema, { tipo: 'cupon', monto: 10, cliente_id: 'CLI-002' })!, /no permitido/);
  assert.match(validateSchema(schema, { tipo: 'cupon' })!, /obligatorio: monto/);
  assert.match(validateSchema(schema, { tipo: 'cupon', monto: Number.NaN })!, /número/);
  assert.match(validateSchema(schema, { tipo: 'regalo', monto: 10 })!, /uno de/);
  // "hasOwnProperty" o "constructor" no deben colarse por el prototipo.
  assert.match(validateSchema(schema, { tipo: 'cupon', monto: 1, constructor: 'x' })!, /no permitido/);
});

test('el resumen del sistema cuenta llamadas y rechazos del modelo, no los del sistema', () => {
  const session = new Session('CLI-001');
  const baseEntry = { iteration: 1, permission: null, args: {}, from_cache: false, repeat_count: 1, result_summary: '', duration_ms: 0 };
  appendLogEntry(session, { ...baseEntry, tool: 'consultar_pedido', validation: 'ok', source: 'modelo' });
  appendLogEntry(session, { ...baseEntry, tool: 'consultar_pedido', validation: 'pedido_no_encontrado', source: 'modelo' });
  appendLogEntry(session, { ...baseEntry, tool: 'consultar_pedido', validation: 'numero_pedido_no_visto', source: 'modelo' });
  appendLogEntry(session, { ...baseEntry, tool: 'escalar_a_humano', validation: 'ok', source: 'sistema' });

  const summary = buildSystemSummary(session, { Origen: 'prueba' });
  assert.match(summary, /Llamadas a herramientas: 3 \(rechazadas por validación: 1\)/);
  assert.match(summary, /Origen: prueba$/);
});

test('summarizeResult recorta a 140 caracteres', () => {
  const summary = summarizeResult({ texto: 'x'.repeat(500) });
  assert.equal(summary.length, 140);
  assert.ok(summary.endsWith('...'));
  assert.equal(summarizeResult({ ok: 1 }), '{"ok":1}');
});

test('extractOrderNumbers normaliza variantes y quita repetidos en orden de aparición', () => {
  assert.deepEqual(extractOrderNumbers('mi pedido ta 1002 y TA-1001, también TA1001'), ['TA-1002', 'TA-1001']);
  assert.deepEqual(extractOrderNumbers('sin pedidos; TA-12345 y XTA-1001 no cuentan'), []);
});

test('normalizeOrderNumber acepta solo un número completo', () => {
  assert.equal(normalizeOrderNumber('ta-1002'), 'TA-1002');
  assert.equal(normalizeOrderNumber(' TA 1002 '), 'TA-1002');
  for (const value of ['1002', 'TA-100', 'TA-1002 y TA-1001', 1002, null]) assert.equal(normalizeOrderNumber(value), null, String(value));
});

test('markOrdersAsSeen devuelve solo los pedidos nuevos', () => {
  const session = new Session('CLI-001');
  assert.deepEqual(markOrdersAsSeen(session, 'TA-1001 y TA-1002'), ['TA-1001', 'TA-1002']);
  assert.deepEqual(markOrdersAsSeen(session, 'otra vez TA-1001 y TA-1987'), ['TA-1987']);
  assert.equal(session.seenOrders.size, 3);
});
