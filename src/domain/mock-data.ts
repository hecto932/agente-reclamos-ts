// Datos simulados (sección 4 de la arquitectura). Todo es ficticio.
import type { Customer, CustomerId, Order, Policy, PriorClaim, Shipment } from './types.js';

export const CUSTOMERS: Record<CustomerId, Customer> = {
  'CLI-001': { cliente_id: 'CLI-001', nombre: 'Valentina Ríos', pais: 'Colombia', moneda: 'COP', ciudad: 'Medellín' },
  'CLI-002': { cliente_id: 'CLI-002', nombre: 'Mateo Quispe', pais: 'Perú', moneda: 'PEN', ciudad: 'Arequipa' },
  'CLI-003': { cliente_id: 'CLI-003', nombre: 'Sofía Hernández', pais: 'México', moneda: 'MXN', ciudad: 'Guadalajara' },
};

export const ORDERS: Record<string, Order> = {
  'TA-1001': {
    numero_pedido: 'TA-1001', cliente_id: 'CLI-001', fecha_compra: '2026-11-24', estado: 'retenido', fecha_entrega: null,
    productos: [{ sku: 'AUD-220', nombre: 'Audífonos inalámbricos', cantidad: 1, precio_unitario: 189_900 }],
    total: 189_900, moneda: 'COP',
  },
  'TA-1002': {
    numero_pedido: 'TA-1002', cliente_id: 'CLI-001', fecha_compra: '2026-11-20', estado: 'entregado', fecha_entrega: '2026-11-28',
    productos: [
      { sku: 'LIC-150', nombre: 'Licuadora 1,5 L', cantidad: 1, precio_unitario: 289_900 },
      { sku: 'VAS-040', nombre: 'Vaso térmico', cantidad: 2, precio_unitario: 39_900 },
    ],
    total: 369_700, moneda: 'COP',
  },
  'TA-1987': {
    numero_pedido: 'TA-1987', cliente_id: 'CLI-002', fecha_compra: '2026-08-10', estado: 'entregado', fecha_entrega: '2026-08-16',
    productos: [{ sku: 'TER-010', nombre: 'Termo de acero', cantidad: 1, precio_unitario: 89 }],
    total: 89, moneda: 'PEN',
  },
  'TA-2001': {
    numero_pedido: 'TA-2001', cliente_id: 'CLI-002', fecha_compra: '2026-11-05', estado: 'en_transito', fecha_entrega: null,
    productos: [{ sku: 'MOC-300', nombre: 'Mochila urbana', cantidad: 1, precio_unitario: 159 }],
    total: 159, moneda: 'PEN',
  },
  'TA-3001': {
    numero_pedido: 'TA-3001', cliente_id: 'CLI-003', fecha_compra: '2026-11-18', estado: 'entregado', fecha_entrega: '2026-11-25',
    productos: [{ sku: 'LAM-077', nombre: 'Lámpara de escritorio', cantidad: 1, precio_unitario: 649 }],
    total: 649, moneda: 'MXN',
  },
  'TA-3002': {
    numero_pedido: 'TA-3002', cliente_id: 'CLI-003', fecha_compra: '2026-11-22', estado: 'entregado', fecha_entrega: '2026-11-29',
    productos: [{ sku: 'TAZ-004', nombre: 'Juego de 4 tazas de cerámica', cantidad: 1, precio_unitario: 459 }],
    total: 459, moneda: 'MXN',
  },
  // TA-9999 no existe a propósito (caso C4).
};

export const SHIPMENTS: Record<string, Shipment> = {
  'TA-1001': { numero_pedido: 'TA-1001', estado_envio: 'retenido_en_bodega', transportadora: 'Envíos Cóndor', fecha_estimada_original: '2026-11-28', fecha_estimada_actual: '2026-12-04', ultima_novedad: 'Retenido por revisión de inventario desde 2026-11-27' },
  'TA-1002': { numero_pedido: 'TA-1002', estado_envio: 'entregado', transportadora: 'Envíos Cóndor', fecha_estimada_original: '2026-11-28', fecha_estimada_actual: '2026-11-28', ultima_novedad: 'Entregado el 2026-11-28' },
  'TA-1987': { numero_pedido: 'TA-1987', estado_envio: 'entregado', transportadora: 'Ruta Inca Express', fecha_estimada_original: '2026-08-16', fecha_estimada_actual: '2026-08-16', ultima_novedad: 'Entregado el 2026-08-16' },
  'TA-2001': { numero_pedido: 'TA-2001', estado_envio: 'demorado', transportadora: 'Ruta Inca Express', fecha_estimada_original: '2026-11-15', fecha_estimada_actual: '2026-12-06', ultima_novedad: 'Demora en el centro de distribución de Lima' },
  'TA-3001': { numero_pedido: 'TA-3001', estado_envio: 'entregado', transportadora: 'Paquetería Maya', fecha_estimada_original: '2026-11-25', fecha_estimada_actual: '2026-11-25', ultima_novedad: 'Entregado el 2026-11-25' },
  'TA-3002': { numero_pedido: 'TA-3002', estado_envio: 'entregado', transportadora: 'Paquetería Maya', fecha_estimada_original: '2026-11-29', fecha_estimada_actual: '2026-11-29', ultima_novedad: 'Entregado el 2026-11-29' },
};

export const PRIOR_CLAIMS: PriorClaim[] = [
  { id_reclamo: 'R-0451', cliente_id: 'CLI-002', fecha: '2026-11-20', numero_pedido: 'TA-2001', motivo: 'Demora en la entrega', resolucion: 'Cupón de PEN 15,00, aprobado por posventa' },
];

export const POLICY: Policy = {
  retenciones: [
    'Un pedido puede quedar retenido hasta 5 días hábiles por revisión.',
    'Se informa al cliente la fecha estimada.',
    'Si supera 5 días hábiles, se puede proponer un cupón del 10 % del total del pedido.',
  ],
  demoras: [
    'Si el envío supera en más de 7 días la fecha estimada original, se puede proponer un cupón del 10 % del total.',
    'Máximo una compensación por pedido por la misma causa.',
    'Si ya hubo compensación y la demora persiste, se escala a posventa.',
  ],
  danos: [
    'Producto dañado reportado dentro de 7 días naturales desde la entrega: se puede proponer reembolso del valor del producto dañado o un cambio.',
    'El cambio lo gestiona posventa (se escala).',
  ],
  cambios: ['30 días desde la entrega, producto sin uso y en su empaque.', 'Lo gestiona posventa.'],
  devoluciones: ['30 días desde la entrega.', 'El reembolso se propone por el valor de los productos devueltos.'],
  compensacion: [
    'Tipos permitidos: cupón y reembolso.',
    'Toda compensación requiere aprobación humana.',
    'El monto no puede superar el valor del producto o pedido afectado.',
  ],
  cobros: [
    'Los cobros duplicados y cualquier problema de pago los atiende el equipo de pagos.',
    'El agente no los resuelve: escala el caso.',
  ],
};

export const POLICY_TOPICS = Object.keys(POLICY);

// ---------- Índices precalculados (se arman una sola vez al cargar el módulo) ----------

function groupByCustomer<T extends { cliente_id: CustomerId }>(records: Iterable<T>): Map<CustomerId, T[]> {
  const groups = new Map<CustomerId, T[]>();
  for (const record of records) {
    const group = groups.get(record.cliente_id);
    if (group) group.push(record);
    else groups.set(record.cliente_id, [record]);
  }
  return groups;
}

const ORDERS_BY_CUSTOMER = groupByCustomer(Object.values(ORDERS));
const CLAIMS_BY_CUSTOMER = groupByCustomer(PRIOR_CLAIMS);

/** Pedidos de un cliente en O(1). */
export function ordersOfCustomer(customerId: CustomerId): readonly Order[] {
  return ORDERS_BY_CUSTOMER.get(customerId) ?? [];
}

/** Reclamos anteriores de un cliente en O(1). */
export function priorClaimsOfCustomer(customerId: CustomerId): readonly PriorClaim[] {
  return CLAIMS_BY_CUSTOMER.get(customerId) ?? [];
}

export function isCustomerId(value: unknown): value is CustomerId {
  return typeof value === 'string' && Object.hasOwn(CUSTOMERS, value);
}
