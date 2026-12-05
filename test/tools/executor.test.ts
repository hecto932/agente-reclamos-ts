// Pipeline de controles de cada llamada: existe → esquema → formato → pedido visto → caché → ejecutar → registrar.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Session } from '../../src/agent/session.js';
import { escalateBySystem, executeTool } from '../../src/tools/executor.js';

test('una herramienta inexistente se rechaza y se registra sin permiso', () => {
  const session = new Session('CLI-001');
  const call = executeTool(session, 'ejecutar_reembolso', { monto: 1 }, 1);
  assert.equal(call.entry.validation, 'herramienta_inexistente');
  assert.equal(call.entry.permission, null);
  assert.ok((call.result as { disponibles: string[] }).disponibles.includes('consultar_pedido'));
});

test('el modelo no puede pasar cliente_id (el esquema rechaza campos extra)', () => {
  const session = new Session('CLI-001');
  const call = executeTool(session, 'consultar_historial_cliente', { cliente_id: 'CLI-002' }, 1);
  assert.equal(call.entry.validation, 'argumentos_invalidos');
  assert.match((call.result as { detalle: string }).detalle, /no permitido: cliente_id/);
});

test('una entrada que no es objeto se rechaza', () => {
  const session = new Session('CLI-001');
  for (const input of [null, 'TA-1001', ['TA-1001'], 42]) {
    assert.equal(executeTool(session, 'consultar_pedido', input, 1).entry.validation, 'argumentos_invalidos', String(input));
  }
});

test('un número de pedido con formato inválido se rechaza', () => {
  const session = new Session('CLI-001');
  const call = executeTool(session, 'consultar_pedido', { numero_pedido: '1001' }, 1);
  assert.equal(call.entry.validation, 'argumentos_invalidos');
  assert.match((call.result as { detalle: string }).detalle, /TA-####/);
});

test('solo se aceptan números de pedido que ya aparecieron', () => {
  const session = new Session('CLI-001');
  assert.equal(executeTool(session, 'consultar_pedido', { numero_pedido: 'TA-1002' }, 1).entry.validation, 'numero_pedido_no_visto');
  session.seenOrders.add('TA-1002');
  assert.equal(executeTool(session, 'consultar_pedido', { numero_pedido: 'TA-1002' }, 1).entry.validation, 'ok');
});

test('"ta 1002" y "TA-1002" son la misma consulta: se normaliza antes de la caché', () => {
  const session = new Session('CLI-001');
  session.seenOrders.add('TA-1002');
  executeTool(session, 'consultar_pedido', { numero_pedido: 'TA-1002' }, 1);
  const second = executeTool(session, 'consultar_pedido', { numero_pedido: ' ta 1002 ' }, 1);
  assert.equal(second.entry.from_cache, true);
  assert.equal(second.entry.repeat_count, 2);
  assert.deepEqual(second.entry.args, { numero_pedido: 'TA-1002' });
});

test('una consulta repetida devuelve el dato anterior con un aviso y conserva su validación', () => {
  const session = new Session('CLI-001');
  session.seenOrders.add('TA-2001');
  executeTool(session, 'consultar_pedido', { numero_pedido: 'TA-2001' }, 1);
  const repeated = executeTool(session, 'consultar_pedido', { numero_pedido: 'TA-2001' }, 1);
  assert.equal(repeated.entry.validation, 'rechazo_propiedad');
  assert.match((repeated.result as { aviso: string }).aviso, /consulta_repetida/);
});

test('un monto rechazado no se guarda en caché: el modelo puede corregirlo', () => {
  const session = new Session('CLI-001');
  session.seenOrders.add('TA-1002');
  const args = { tipo: 'cupon', monto: 1000, motivo: 'x' };
  assert.equal(executeTool(session, 'proponer_compensacion', args, 1).entry.validation, 'monto_fuera_de_rango');
  executeTool(session, 'consultar_pedido', { numero_pedido: 'TA-1002' }, 1);
  const retry = executeTool(session, 'proponer_compensacion', args, 1);
  assert.equal(retry.entry.validation, 'ok');
  assert.equal(retry.entry.from_cache, false);
});

test('el tope de compensación es acumulado: varias propuestas no suman más que el pedido consultado', () => {
  const session = new Session('CLI-001');
  session.seenOrders.add('TA-1002');
  executeTool(session, 'consultar_pedido', { numero_pedido: 'TA-1002' }, 1);
  const total = session.highestLookedUpOrderTotal();
  assert.ok(total > 0);

  const first = executeTool(session, 'proponer_compensacion', { tipo: 'cupon', monto: total - 1, motivo: 'daño' }, 1);
  assert.equal(first.entry.validation, 'ok');
  // Otro motivo (otra clave de caché) no alcanza para saltarse el tope.
  const second = executeTool(session, 'proponer_compensacion', { tipo: 'reembolso', monto: 2, motivo: 'otro motivo' }, 1);
  assert.equal(second.entry.validation, 'monto_fuera_de_rango');
  assert.match((second.result as { detalle: string }).detalle, /no superar 1 /);
  assert.equal(session.pendingProposals.length, 1);
  assert.equal(session.pendingCompensationTotal(), total - 1);

  const exact = executeTool(session, 'proponer_compensacion', { tipo: 'reembolso', monto: 1, motivo: 'resto' }, 1);
  assert.equal(exact.entry.validation, 'ok');
  assert.equal(session.pendingCompensationTotal(), total);
});

test('una propuesta idéntica (mismo tipo y monto) no crea otra aunque cambie el motivo', () => {
  const session = new Session('CLI-001');
  session.seenOrders.add('TA-1002');
  executeTool(session, 'consultar_pedido', { numero_pedido: 'TA-1002' }, 1);
  const first = executeTool(session, 'proponer_compensacion', { tipo: 'cupon', monto: 10, motivo: 'a' }, 1);
  const again = executeTool(session, 'proponer_compensacion', { tipo: 'cupon', monto: 10, motivo: 'b' }, 1);
  assert.equal(again.entry.validation, 'ok');
  assert.equal((again.result as { id_propuesta: string }).id_propuesta, (first.result as { id_propuesta: string }).id_propuesta);
  assert.equal((again.result as { aviso: string }).aviso, 'propuesta_ya_existente');
  assert.equal(session.pendingProposals.length, 1);
});

test('el texto del modelo nunca marca pedidos como vistos; los resultados exitosos sí', () => {
  const session = new Session('CLI-001');
  executeTool(session, 'escalar_a_humano', { resumen: 'revisar TA-1001' }, 1);
  assert.ok(!session.seenOrders.has('TA-1001'), 'los argumentos del modelo no cuentan');
  executeTool(session, 'consultar_historial_cliente', {}, 1);
  assert.ok(session.seenOrders.has('TA-1001'));
});

test('cada llamada queda en el registro con los campos completos', () => {
  const session = new Session('CLI-001');
  session.tokensUsed = 123;
  executeTool(session, 'buscar_politica', { tema: 'cobros' }, 3);
  executeTool(session, 'no_existe', {}, 3);

  assert.equal(session.log.length, 2);
  const [entry] = session.log;
  assert.equal(entry.seq, 1);
  assert.equal(entry.session_id, session.id);
  assert.equal(entry.iteration, 3);
  assert.equal(entry.tool, 'buscar_politica');
  assert.equal(entry.permission, 'read');
  assert.equal(entry.tokens_total, 123);
  assert.equal(entry.source, 'modelo');
  assert.ok(entry.duration_ms >= 0);
  assert.ok(!Number.isNaN(Date.parse(entry.timestamp)));
  assert.equal(session.log[1].seq, 2);
});

test('escalateBySystem abre un caso sin resumen del modelo y lo registra como del sistema', () => {
  const session = new Session('CLI-001');
  const escalatedCase = escalateBySystem(session, 'tope_vueltas', 6, ['buscar_politica']);
  assert.equal(escalatedCase.origin, 'tope_vueltas');
  assert.equal(escalatedCase.model_summary, null);

  const [entry] = session.log;
  assert.equal(entry.source, 'sistema');
  assert.equal(entry.tool, 'escalar_a_humano');
  assert.deepEqual(entry.args, { origen: 'tope_vueltas', herramientas_no_ejecutadas: ['buscar_politica'] });
  assert.match(entry.result_summary, /CASO-0001/);
});
