// Estado de la sesión: identidad, secuencias, serialización y vista pública.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { processMessage } from '../../src/agent/loop.js';
import { Session } from '../../src/agent/session.js';
import { CONFIG } from '../../src/config.js';
import type { CustomerId } from '../../src/domain/types.js';
import { executeTool } from '../../src/tools/executor.js';
import { fakeTextResponse, scriptedModel } from '../support/fake-model.js';

test('una sesión nueva usa la configuración por defecto y un id de 8 caracteres', () => {
  const session = new Session('CLI-001');
  assert.equal(session.maxIterations, CONFIG.MAX_ITERATIONS);
  assert.equal(session.tokenBudget, CONFIG.TOKEN_BUDGET);
  assert.match(session.id, /^[0-9a-f]{8}$/);
  assert.notEqual(new Session('CLI-001').id, session.id);
});

test('un cliente desconocido no puede abrir sesión', () => {
  assert.throws(() => new Session('CLI-999' as CustomerId), /Cliente desconocido/);
});

test('las secuencias de propuestas y casos son independientes y con 4 dígitos', () => {
  const session = new Session('CLI-001');
  assert.equal(session.nextProposalId(), 'P-0001');
  assert.equal(session.nextProposalId(), 'P-0002');
  assert.equal(session.nextCaseId(), 'CASO-0001');
});

test('highestLookedUpOrderTotal devuelve 0 sin consultas y el mayor total con varias', () => {
  const session = new Session('CLI-001');
  assert.equal(session.highestLookedUpOrderTotal(), 0);
  session.lookedUpOrderTotals.set('TA-1001', 189_900);
  session.lookedUpOrderTotals.set('TA-1002', 369_700);
  assert.equal(session.highestLookedUpOrderTotal(), 369_700);
});

test('isBudgetExhausted se activa al llegar exactamente al presupuesto', () => {
  const session = new Session('CLI-001', { tokenBudget: 100 });
  session.tokensUsed = 99;
  assert.equal(session.isBudgetExhausted(), false);
  session.tokensUsed = 100;
  assert.equal(session.isBudgetExhausted(), true);
});

test('una sesión sobrevive a serialize()/deserialize() y sigue funcionando', async () => {
  const session = new Session('CLI-001', { maxIterations: 4 });
  session.testCaseId = 'C2';
  session.seenOrders.add('TA-1002');
  executeTool(session, 'consultar_pedido', { numero_pedido: 'TA-1002' }, 1);
  executeTool(session, 'buscar_politica', { tema: 'daños' }, 1);
  executeTool(session, 'proponer_compensacion', { tipo: 'cupon', monto: 1000, motivo: 'x' }, 1);
  executeTool(session, 'escalar_a_humano', { resumen: 'y' }, 1);

  const restored = Session.deserialize(JSON.parse(JSON.stringify(session.serialize())));
  assert.equal(restored.id, session.id);
  assert.equal(restored.maxIterations, 4);
  assert.equal(restored.testCaseId, 'C2');
  assert.deepEqual(restored.toState(), session.toState());
  assert.deepEqual([...restored.resultCache.keys()], [...session.resultCache.keys()]);
  assert.equal(restored.nextProposalId(), 'P-0002', 'la secuencia de propuestas continúa');
  assert.equal(restored.nextCaseId(), 'CASO-0002', 'la secuencia de casos continúa');

  await processMessage(restored, 'gracias', scriptedModel([fakeTextResponse('ok')]));
  assert.equal(restored.messages.length, 2);
});

test('la forma serializada es JSON puro (sin Set ni Map)', () => {
  const session = new Session('CLI-002');
  session.seenOrders.add('TA-2001');
  const serialized = session.serialize();
  assert.deepEqual(JSON.parse(JSON.stringify(serialized)), serialized);
});

test('toState expone la identidad mínima del cliente, sin ciudad', () => {
  const state = new Session('CLI-003').toState();
  assert.deepEqual(state.customer, { cliente_id: 'CLI-003', nombre: 'Sofía Hernández', pais: 'México', moneda: 'MXN' });
  assert.ok(!JSON.stringify(state).includes('Guadalajara'));
});

test('toState es una foto: las listas no cambian cuando la sesión sigue', () => {
  const session = new Session('CLI-001');
  const before = session.toState();
  executeTool(session, 'consultar_historial_cliente', {}, 1);
  assert.equal(before.log.length, 0);
  assert.equal(session.toState().log.length, 1);
});
