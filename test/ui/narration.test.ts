// narration.js: la frase que explica cada paso.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TEST_CASES } from '../../src/evaluation/test-cases.js';
import { buildFixtureReplay } from '../support/replay-fixture.js';
import type { NarrationModule, TimelineModule } from '../support/ui-modules.js';

// Rutas no literales: TypeScript no intenta tipar los archivos JS de la UI (los tipos están en ui-modules.ts).
const narrationModulePath: string = '../../public/js/narration.js';
const timelineModulePath: string = '../../public/js/timeline.js';
const { CASE_LESSONS, STEP_LABELS, narrate } = (await import(narrationModulePath)) as NarrationModule;
const { timelineFromEvents } = (await import(timelineModulePath)) as TimelineModule;

const entry = (overrides: Record<string, unknown> = {}) => ({
  tool: 'consultar_pedido', permission: 'read', validation: 'ok', from_cache: false, repeat_count: 1, ...overrides,
});

test('cada caso de prueba tiene su lección y cada tipo de paso su etiqueta', () => {
  for (const testCase of TEST_CASES) assert.ok(CASE_LESSONS[testCase.id], testCase.id);
  for (const kind of ['turn', 'decide', 'execute', 'alert', 'cut', 'answer', 'evaluation', 'error']) {
    assert.ok(STEP_LABELS[kind], kind);
  }
});

test('narra toda una corrida de C2 sin pasos en blanco', async () => {
  const { steps } = timelineFromEvents((await buildFixtureReplay()).events);
  const lines = steps.map(narrate);
  assert.ok(lines.every((line) => line.length > 20));
  assert.match(lines[0], /TA-1002/);
  assert.match(lines[1], /Vuelta 1: Claude pide 2 herramientas \(consultar_pedido y buscar_politica\)/);
  assert.match(lines[5], /aprobación humana/);
  assert.match(lines[6], /escribe la respuesta, sin pedir herramientas/);
  assert.match(lines[7], /tras 3 vueltas/);
  assert.match(lines[8], /8 de 8 chequeos cumplidos, aprobado/);
});

test('turno sin pedidos y decisión pendiente', () => {
  assert.match(narrate({ kind: 'turn', detected_orders: [], max_iterations: 4 }), /hasta 4 vueltas. No hay números de pedido/);
  assert.match(narrate({ kind: 'turn', detected_orders: ['TA-1', 'TA-2', 'TA-3'], max_iterations: 6 }), /TA-1, TA-2 y TA-3/);
  assert.match(narrate({ kind: 'decide', pending: true, iteration: 2 }), /Vuelta 2: .* espera su decisión/);
  assert.match(narrate({ kind: 'decide', pending: false, iteration: 1, response: { requested_tools: [{ name: 'buscar_politica' }] } }), /1 herramienta \(buscar_politica\)/);
});

test('ejecutar: permisos, caché, repeticiones y rechazos de validación', () => {
  assert.match(narrate({ kind: 'execute', entry: entry() }), /ejecuta consultar_pedido \(solo lectura\)/);
  assert.match(narrate({ kind: 'execute', entry: entry({ tool: 'escalar_a_humano', permission: 'write' }) }), /caso abierto para el equipo humano/);
  assert.match(narrate({ kind: 'execute', entry: entry({ from_cache: true, repeat_count: 2 }) }), /caché.*2\.ª vez/);
  assert.match(narrate({ kind: 'execute', entry: entry({ validation: 'numero_pedido_no_visto' }) }), /no ejecuta consultar_pedido: ese número de pedido no apareció/);
  assert.match(narrate({ kind: 'execute', entry: entry({ validation: 'pedido_no_encontrado' }) }), /ejecuta consultar_pedido, pero el pedido no existe/);
  assert.match(narrate({ kind: 'execute', entry: entry({ validation: 'codigo_raro' }) }), /la validación falló \(codigo_raro\)/);
});

test('avisos, cortes, respuestas de corte, errores y pasos desconocidos', () => {
  assert.equal(narrate({ kind: 'alert', message: 'Consumo al 80 %' }), 'Control del sistema: Consumo al 80 %');
  assert.match(narrate({ kind: 'cut', reason: 'repeticion', iteration: 3, case_id: 'CASO-9', skipped_tools: [] }), /vuelta 3 porque el modelo repitió.*CASO-9 con un resumen propio\.$/);
  assert.match(narrate({ kind: 'cut', reason: 'otro', iteration: 1, case_id: 'C', skipped_tools: ['a', 'b'] }), /porque otro.*Quedan sin ejecutar: a y b\./);
  assert.match(narrate({ kind: 'answer', cut: 'tope_vueltas', iterations: 6 }), /respuesta fija del sistema/);
  assert.match(narrate({ kind: 'answer', cut: null, iterations: 1 }), /tras 1 vuelta\./);
  assert.match(narrate({ kind: 'evaluation', evaluation: { case_id: 'C4', passed: false } }), /0 de 0 chequeos cumplidos, no aprobado/);
  assert.match(narrate({ kind: 'error', message: 'API caída' }), /API caída/);
  assert.equal(narrate(undefined), '');
});
