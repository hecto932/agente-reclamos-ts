// timeline.js: de eventos del bucle a pasos visibles (lo usan el modo en vivo y las grabaciones).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TimelineModule } from '../support/ui-modules.js';
import { buildFixtureReplay } from '../support/replay-fixture.js';

// Ruta no literal: TypeScript no intenta tipar el archivo JS de la UI (los tipos están en ui-modules.ts).
const timelineModulePath: string = '../../public/js/timeline.js';
const { createTimeline, phaseOf, readingTime, snapshotAt, timelineFromEvents } = (await import(timelineModulePath)) as TimelineModule;
const replay = await buildFixtureReplay();

test('una corrida de C2 se convierte en pasos: turno, 3 decisiones, 3 herramientas, respuesta y evaluación', () => {
  const { steps } = timelineFromEvents(replay.events);
  assert.deepEqual(
    steps.map((step) => step.kind),
    ['turn', 'decide', 'execute', 'execute', 'decide', 'execute', 'decide', 'answer', 'evaluation'],
  );
  assert.ok(steps.filter((step) => step.kind === 'decide').every((step) => !step.pending && step.response));
  assert.equal(steps.at(-1)?.evaluation.passed, true);
});

test('la respuesta del modelo completa el paso "Decidir" pendiente en lugar de crear otro', () => {
  const timeline = createTimeline();
  timeline.push({ type: 'turn_start', text: 'hola', detected_orders: [], max_iterations: 6, key_source: 'user' });
  assert.deepEqual(timeline.push({ type: 'iteration_start', iteration: 1, max_iterations: 6 }), { index: 1, change: 'added' });
  assert.equal(timeline.steps[1].pending, true);
  const response = { type: 'model_response', iteration: 1, stop_reason: 'end_turn', text: 'Hola', requested_tools: [], input_tokens: 10, output_tokens: 2, tokens_used: 12, token_budget: 100, duration_ms: 5 };
  assert.deepEqual(timeline.push(response), { index: 1, change: 'updated' });
  assert.equal(timeline.steps[1].pending, false);
  assert.equal(timeline.push({ ...response, iteration: 9 }), null, 'sin un paso pendiente de esa vuelta no hay nada que completar');
});

test('los eventos state se cuelgan del último paso; sin pasos, se ignoran', () => {
  const timeline = createTimeline();
  const state = { tokens_used: 50 };
  assert.equal(timeline.push({ type: 'state', state }), null);
  timeline.push({ type: 'alert', level: 'warning', message: 'ojo' });
  assert.deepEqual(timeline.push({ type: 'state', state }), { index: 0, change: 'state' });
  assert.equal(timeline.steps[0].state, state);
  assert.equal(timeline.push({ type: 'desconocido' }), null);
});

test('cortes y errores también son pasos', () => {
  const timeline = timelineFromEvents([
    { type: 'cut', reason: 'tope_vueltas', iteration: 2, case_id: 'CASO-1', skipped_tools: ['consultar_envio'] },
    { type: 'error', message: 'caída' },
  ]);
  assert.deepEqual(timeline.steps.map((step) => step.kind), ['cut', 'error']);
});

test('phaseOf: qué nodo del diagrama se enciende en cada paso', () => {
  assert.equal(phaseOf(undefined), 'idle');
  assert.equal(phaseOf({ kind: 'turn' }), 'idle');
  assert.equal(phaseOf({ kind: 'decide' }), 'decide');
  assert.equal(phaseOf({ kind: 'execute' }), 'observe');
  assert.equal(phaseOf({ kind: 'answer' }), 'answer');
  assert.equal(phaseOf({ kind: 'cut' }), 'cut');
  assert.equal(phaseOf({ kind: 'alert' }), null, 'un aviso no mueve el diagrama');
  assert.equal(phaseOf({ kind: 'evaluation' }), null);
});

test('snapshotAt reconstruye vuelta, tokens, fase y estado en cualquier punto de la grabación', () => {
  const { steps } = timelineFromEvents(replay.events);
  assert.deepEqual(snapshotAt(steps, 0), { phase: 'idle', iteration: 0, max_iterations: null, tokens_used: null, state: null });

  const afterFirstDecision = snapshotAt(steps, 2);
  assert.equal(afterFirstDecision.phase, 'decide');
  assert.equal(afterFirstDecision.iteration, 1);
  assert.equal(afterFirstDecision.max_iterations, 6);
  assert.equal(afterFirstDecision.tokens_used, 1290);

  const afterTools = snapshotAt(steps, 4);
  assert.equal(afterTools.phase, 'observe');
  assert.equal(afterTools.state?.log.length, 2, 'el estado tras ejecutar las dos herramientas');

  const end = snapshotAt(steps, steps.length);
  assert.equal(end.phase, 'answer', 'la evaluación no cambia la fase');
  assert.equal(end.iteration, 3);
  assert.equal(end.state?.pending_proposals.length, 1);
});

test('readingTime: más tiempo donde hay más que leer', () => {
  const { steps } = timelineFromEvents(replay.events);
  const firstDecision = steps[1];
  assert.equal(readingTime(firstDecision), 2600 + 2 * 400);
  assert.ok(readingTime({ kind: 'evaluation' }) > readingTime({ kind: 'turn' }));
  assert.equal(readingTime({ kind: 'decide', response: null }), 2600);
  assert.equal(readingTime(undefined), 2000);
});
