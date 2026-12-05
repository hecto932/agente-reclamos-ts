// Herramientas como funciones (sección 3 de la arquitectura).
// Los nombres, argumentos y resultados quedan en español: es lo que ve el modelo.
import type Anthropic from '@anthropic-ai/sdk';
import type { CompensationKind, CutReason, EscalatedCase, Permission, Proposal, ValidationCode } from '../agent/events.js';
import type { Session } from '../agent/session.js';
import { ORDERS, POLICY, POLICY_TOPICS, SHIPMENTS, ordersOfCustomer, priorClaimsOfCustomer } from '../domain/mock-data.js';
import type { Order } from '../domain/types.js';
import { buildSystemSummary, normalizeText, type SimpleSchema } from './guards.js';

export type ToolArgs = Record<string, unknown>;

export interface ToolOutcome {
  result: unknown;
  validation: ValidationCode;
}

export interface ToolDefinition {
  name: string;
  description: string;
  schema: SimpleSchema;
  permission: Permission;
  /** true si recibe numero_pedido y debe pasar por el control de "pedido visto". */
  takesOrderNumber: boolean;
  run(session: Session, args: ToolArgs): ToolOutcome;
}

const ORDER_NUMBER_SCHEMA: SimpleSchema = {
  type: 'object',
  properties: { numero_pedido: { type: 'string', description: 'Número de pedido, formato TA-####' } },
  required: ['numero_pedido'],
  additionalProperties: false,
};

const ORDER_NOT_FOUND = { error: 'pedido_no_encontrado', detalle: 'No hay un pedido con ese número en tu cuenta.' };

type OwnOrderLookup = { validation: 'ok'; order: Order } | { validation: 'pedido_no_encontrado' | 'rechazo_propiedad'; order?: undefined };

/** Busca un pedido SOLO dentro de la cuenta del cliente de la sesión. */
function findOwnOrder(session: Session, orderNumber: string): OwnOrderLookup {
  const order = ORDERS[orderNumber];
  if (!order) return { validation: 'pedido_no_encontrado' };
  // Pedido de otro cliente: al modelo se le devuelve lo mismo que si no existiera,
  // pero el registro guarda la causa real.
  if (order.cliente_id !== session.customer.cliente_id) return { validation: 'rechazo_propiedad' };
  return { validation: 'ok', order };
}

/** Abre un caso para posventa, sea por pedido del modelo o por un corte del sistema. */
export function openEscalatedCase(session: Session, origin: 'modelo' | CutReason, modelSummary: string | null): EscalatedCase {
  const escalatedCase: EscalatedCase = {
    case_id: session.nextCaseId(),
    session_id: session.id,
    customer_id: session.customer.cliente_id,
    origin,
    model_summary: modelSummary,
    system_summary: buildSystemSummary(session, { Origen: origin }),
    status: 'abierto',
    timestamp: new Date().toISOString(),
  };
  session.escalatedCases.push(escalatedCase);
  return escalatedCase;
}

const lookUpOrder: ToolDefinition = {
  name: 'consultar_pedido',
  description:
    'Úsala cuando necesites el estado, la fecha de compra o los productos de un pedido del cliente. Solo con números de pedido que el cliente haya escrito o que hayan salido en un resultado de herramienta. Formato: TA-####.',
  schema: ORDER_NUMBER_SCHEMA,
  permission: 'read',
  takesOrderNumber: true,
  run(session, args) {
    const lookup = findOwnOrder(session, args.numero_pedido as string);
    if (!lookup.order) return { result: ORDER_NOT_FOUND, validation: lookup.validation };
    session.lookedUpOrderTotals.set(lookup.order.numero_pedido, lookup.order.total);
    const { cliente_id: _hiddenCustomerId, ...publicOrder } = lookup.order;
    return { result: publicOrder, validation: 'ok' };
  },
};

const lookUpShipment: ToolDefinition = {
  name: 'consultar_envio',
  description:
    'Úsala cuando el reclamo trate de dónde está un pedido, de una demora o de una fecha de llegada. Solo con números de pedido ya vistos en la conversación o en resultados.',
  schema: ORDER_NUMBER_SCHEMA,
  permission: 'read',
  takesOrderNumber: true,
  run(session, args) {
    const lookup = findOwnOrder(session, args.numero_pedido as string);
    if (!lookup.order) return { result: ORDER_NOT_FOUND, validation: lookup.validation };
    return { result: SHIPMENTS[lookup.order.numero_pedido], validation: 'ok' };
  },
};

const lookUpCustomerHistory: ToolDefinition = {
  name: 'consultar_historial_cliente',
  description:
    'Úsala cuando el cliente no dé número de pedido, cuando mencione un reclamo anterior, o antes de proponer una compensación para revisar si ya recibió una por el mismo pedido. No recibe parámetros: siempre es el cliente de la sesión.',
  schema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  permission: 'read',
  takesOrderNumber: false,
  run(session) {
    const customerId = session.customer.cliente_id;
    const compras = ordersOfCustomer(customerId).map(({ numero_pedido, fecha_compra, estado, total, moneda }) => ({
      numero_pedido,
      fecha_compra,
      estado,
      total,
      moneda,
    }));
    const reclamos_anteriores = priorClaimsOfCustomer(customerId).map(({ cliente_id: _hiddenCustomerId, ...claim }) => claim);
    return { result: { compras, reclamos_anteriores }, validation: 'ok' };
  },
};

const searchPolicy: ToolDefinition = {
  name: 'buscar_politica',
  description: `Úsala antes de proponer cualquier compensación o de decir al cliente qué le corresponde. Temas: ${POLICY_TOPICS.join(', ')}.`,
  schema: {
    type: 'object',
    properties: { tema: { type: 'string', description: 'Tema de la política' } },
    required: ['tema'],
    additionalProperties: false,
  },
  permission: 'read',
  takesOrderNumber: false,
  run(session, args) {
    const query = normalizeText(args.tema as string);
    const topic = POLICY_TOPICS.find((candidate) => query.includes(candidate) || candidate.includes(query));
    if (!topic) {
      return { result: { error: 'tema_no_encontrado', temas_disponibles: POLICY_TOPICS }, validation: 'tema_no_encontrado' };
    }
    session.consultedPolicies.add(topic);
    return { result: { tema: topic, reglas: POLICY[topic] }, validation: 'ok' };
  },
};

const proposeCompensation: ToolDefinition = {
  name: 'proponer_compensacion',
  description:
    'Úsala solo cuando la política consultada permita una compensación. Crea una propuesta que queda PENDIENTE de aprobación humana; no ejecuta nada. Nunca le digas al cliente que la compensación está aprobada o hecha.',
  schema: {
    type: 'object',
    properties: {
      tipo: { type: 'string', enum: ['cupon', 'reembolso'] },
      monto: { type: 'number', description: 'Monto en la moneda del cliente' },
      motivo: { type: 'string' },
    },
    required: ['tipo', 'monto', 'motivo'],
    additionalProperties: false,
  },
  permission: 'human_approval',
  takesOrderNumber: false,
  run(session, args) {
    const amount = args.monto as number;
    const kind = args.tipo as CompensationKind;
    const currency = session.customer.moneda;

    // Arquitectura 5.3: una propuesta idéntica (mismo tipo y monto) no crea otra, aunque cambie el motivo.
    const duplicate = session.pendingProposals.find((proposal) => proposal.kind === kind && proposal.amount === amount);
    if (duplicate) {
      return { result: { id_propuesta: duplicate.proposal_id, estado: duplicate.status, aviso: 'propuesta_ya_existente' }, validation: 'ok' };
    }

    // Decisión del prototipo (nota 3): el monto no puede superar el pedido más alto consultado.
    // El tope es ACUMULADO: varias propuestas no pueden sumar más que ese pedido.
    const maxAmount = session.highestLookedUpOrderTotal();
    const alreadyProposed = session.pendingCompensationTotal();
    const remaining = Math.max(0, maxAmount - alreadyProposed);
    if (amount <= 0 || amount > remaining) {
      let detail = 'Consulta primero el pedido afectado con consultar_pedido.';
      if (maxAmount && alreadyProposed) {
        detail = `Ya hay ${session.pendingProposals.length} propuesta(s) pendiente(s) por ${alreadyProposed} ${currency}: el monto debe ser mayor que 0 y no superar ${remaining} ${currency}.`;
      } else if (maxAmount) {
        detail = `El monto debe ser mayor que 0 y no superar ${maxAmount} ${currency}.`;
      }
      return { result: { error: 'monto_fuera_de_rango', detalle: detail }, validation: 'monto_fuera_de_rango' };
    }

    const proposal: Proposal = {
      proposal_id: session.nextProposalId(),
      session_id: session.id,
      customer_id: session.customer.cliente_id,
      kind,
      amount,
      currency,
      model_reason: String(args.motivo),
      system_summary: buildSystemSummary(session, { Tipo: kind, Monto: `${amount} ${currency}` }),
      status: 'pendiente_aprobacion',
      timestamp: new Date().toISOString(),
    };
    session.pendingProposals.push(proposal);
    return { result: { id_propuesta: proposal.proposal_id, estado: proposal.status }, validation: 'ok' };
  },
};

const escalateToHuman: ToolDefinition = {
  name: 'escalar_a_humano',
  description:
    'Úsala cuando falte información que no puedes obtener, cuando el caso no encaje en la política, cuando el tema sea de otro equipo (por ejemplo, cobros) o cuando el cliente ya fue compensado y el problema sigue.',
  schema: {
    type: 'object',
    properties: { resumen: { type: 'string', description: 'Resumen breve del caso para el equipo de posventa' } },
    required: ['resumen'],
    additionalProperties: false,
  },
  permission: 'write',
  takesOrderNumber: false,
  run(session, args) {
    const escalatedCase = openEscalatedCase(session, 'modelo', String(args.resumen));
    return { result: { id_caso: escalatedCase.case_id, estado: escalatedCase.status }, validation: 'ok' };
  },
};

export const TOOLS: readonly ToolDefinition[] = [
  lookUpOrder,
  lookUpShipment,
  lookUpCustomerHistory,
  searchPolicy,
  proposeCompensation,
  escalateToHuman,
];

export const TOOL_NAMES = TOOLS.map((tool) => tool.name);

export const TOOLS_BY_NAME: ReadonlyMap<string, ToolDefinition> = new Map(TOOLS.map((tool) => [tool.name, tool]));

/** Definiciones en el formato de la API de Claude. */
export const CLAUDE_TOOL_DEFINITIONS: Anthropic.Messages.Tool[] = TOOLS.map((tool) => ({
  name: tool.name,
  description: tool.description,
  input_schema: tool.schema as unknown as Anthropic.Messages.Tool.InputSchema,
}));
