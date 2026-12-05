// Coherencia de los datos simulados y de sus índices precalculados.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CUSTOMERS,
  ORDERS,
  POLICY,
  POLICY_TOPICS,
  PRIOR_CLAIMS,
  SHIPMENTS,
  isCustomerId,
  ordersOfCustomer,
  priorClaimsOfCustomer,
} from '../../src/domain/mock-data.js';
import type { CustomerId } from '../../src/domain/types.js';

const customerIds = Object.keys(CUSTOMERS) as CustomerId[];

test('cada pedido tiene su envío, un cliente válido y la moneda de ese cliente', () => {
  for (const [orderNumber, order] of Object.entries(ORDERS)) {
    assert.equal(order.numero_pedido, orderNumber, 'la clave coincide con el número');
    assert.ok(SHIPMENTS[orderNumber], `${orderNumber} tiene envío`);
    assert.ok(isCustomerId(order.cliente_id));
    assert.equal(order.moneda, CUSTOMERS[order.cliente_id].moneda);
  }
});

test('el total de cada pedido es la suma de sus productos', () => {
  for (const order of Object.values(ORDERS)) {
    const itemsTotal = order.productos.reduce((sum, item) => sum + item.cantidad * item.precio_unitario, 0);
    assert.equal(order.total, itemsTotal, order.numero_pedido);
  }
});

test('TA-9999 no existe a propósito (caso C4)', () => {
  assert.equal(ORDERS['TA-9999'], undefined);
});

test('ordersOfCustomer coincide con filtrar todos los pedidos y no mezcla clientes', () => {
  for (const customerId of customerIds) {
    const expected = Object.values(ORDERS).filter((order) => order.cliente_id === customerId);
    assert.deepEqual(ordersOfCustomer(customerId), expected);
  }
});

test('priorClaimsOfCustomer coincide con filtrar todos los reclamos', () => {
  for (const customerId of customerIds) {
    assert.deepEqual(
      priorClaimsOfCustomer(customerId),
      PRIOR_CLAIMS.filter((claim) => claim.cliente_id === customerId),
    );
  }
  assert.deepEqual(priorClaimsOfCustomer('CLI-001'), [], 'un cliente sin reclamos devuelve lista vacía');
});

test('isCustomerId acepta solo ids existentes (y no claves del prototipo)', () => {
  assert.equal(isCustomerId('CLI-002'), true);
  for (const value of ['CLI-999', 'cli-001', '', 'toString', 'constructor', 1, null, undefined]) {
    assert.equal(isCustomerId(value), false, String(value));
  }
});

test('POLICY_TOPICS lista los temas de la política sin acentos', () => {
  assert.deepEqual(POLICY_TOPICS, Object.keys(POLICY));
  for (const topic of POLICY_TOPICS) assert.match(topic, /^[a-z]+$/);
});
