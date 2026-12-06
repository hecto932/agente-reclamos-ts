import type Anthropic from '@anthropic-ai/sdk';
import { CONFIG } from '../config.js';
import { CUSTOMERS } from '../domain/mock-data.js';
import type { Customer, CustomerId } from '../domain/types.js';
import type { EscalatedCase, LogEntry, Proposal, SessionState, ValidationCode } from './events.js';

export interface CachedToolResult {
  result: unknown;
  isError: boolean;
  validation: ValidationCode;
}

export interface SessionOptions {
  id?: string;
  maxIterations?: number;
  tokenBudget?: number;
}

/** Forma serializada de una sesión (JSON puro: sin Set ni Map). Sirve para inspeccionarla o copiarla. */
export interface SerializedSession {
  id: string;
  customerId: CustomerId;
  maxIterations: number;
  tokenBudget: number;
  testCaseId: string | null;
  messages: Anthropic.Messages.MessageParam[];
  seenOrders: string[];
  lookedUpOrderTotals: [string, number][];
  consultedPolicies: string[];
  resultCache: [string, CachedToolResult][];
  callCountsThisTurn: [string, number][];
  log: LogEntry[];
  tokensUsed: number;
  budgetWarningSent: boolean;
  pendingProposals: Proposal[];
  escalatedCases: EscalatedCase[];
  proposalSequence: number;
  caseSequence: number;
}

const formatSequence = (prefix: string, value: number) => `${prefix}-${String(value).padStart(4, '0')}`;

/**
 * Estado de una conversación (sección 2 "Memoria" y sección 5).
 * La identidad del cliente se fija aquí, al abrir la sesión, y nunca la toca el modelo.
 * La cola de propuestas pendientes y los casos escalados viven dentro de la sesión
 * para que todo el estado se pueda guardar y recuperar como un solo JSON.
 */
export class Session {
  readonly id: string;
  readonly customer: Customer;
  readonly maxIterations: number;
  readonly tokenBudget: number;
  /** Id del caso de prueba si la sesión se abrió desde uno (para evaluarlo). */
  testCaseId: string | null = null;

  /** Historial que se envía al modelo. */
  messages: Anthropic.Messages.MessageParam[] = [];
  /** Números de pedido vistos en mensajes del cliente o resultados de herramientas (5.1). */
  seenOrders = new Set<string>();
  /** Pedidos propios consultados con éxito → total (para validar montos). */
  lookedUpOrderTotals = new Map<string, number>();
  consultedPolicies = new Set<string>();
  /** Caché de resultados por clave (herramienta + argumentos normalizados) (5.4). */
  resultCache = new Map<string, CachedToolResult>();
  /** Conteo de llamadas idénticas dentro del mensaje actual (5.4). Se reinicia por mensaje. */
  callCountsThisTurn = new Map<string, number>();
  /** Registro de cada llamada a herramienta (5.5). */
  log: LogEntry[] = [];
  tokensUsed = 0;
  budgetWarningSent = false;
  /** Candado en memoria del proceso. Entre instancias, el candado lo pone el almacén. */
  busy = false;

  /** "Sistemas" de la tienda: cola de propuestas pendientes y casos escalados de esta sesión. */
  pendingProposals: Proposal[] = [];
  escalatedCases: EscalatedCase[] = [];
  private proposalSequence = 0;
  private caseSequence = 0;

  constructor(customerId: CustomerId, options: SessionOptions = {}) {
    const customer = CUSTOMERS[customerId];
    if (!customer) throw new Error(`Cliente desconocido: ${customerId}`);
    this.id = options.id ?? globalThis.crypto.randomUUID().slice(0, 8);
    this.customer = customer;
    this.maxIterations = options.maxIterations ?? CONFIG.MAX_ITERATIONS;
    this.tokenBudget = options.tokenBudget ?? CONFIG.TOKEN_BUDGET;
  }

  nextProposalId(): string {
    return formatSequence('P', ++this.proposalSequence);
  }

  nextCaseId(): string {
    return formatSequence('CASO', ++this.caseSequence);
  }

  /** Total más alto entre los pedidos propios consultados (0 si no hay ninguno). */
  highestLookedUpOrderTotal(): number {
    let highest = 0;
    for (const total of this.lookedUpOrderTotals.values()) if (total > highest) highest = total;
    return highest;
  }

  /** Suma de los montos de las propuestas de compensación pendientes de esta sesión. */
  pendingCompensationTotal(): number {
    return this.pendingProposals.reduce((total, proposal) => total + proposal.amount, 0);
  }

  isBudgetExhausted(): boolean {
    return this.tokensUsed >= this.tokenBudget;
  }

  /** Convierte la sesión a JSON puro (para inspeccionarla, copiarla o probarla). */
  serialize(): SerializedSession {
    return {
      id: this.id,
      customerId: this.customer.cliente_id,
      maxIterations: this.maxIterations,
      tokenBudget: this.tokenBudget,
      testCaseId: this.testCaseId,
      messages: this.messages,
      seenOrders: [...this.seenOrders],
      lookedUpOrderTotals: [...this.lookedUpOrderTotals],
      consultedPolicies: [...this.consultedPolicies],
      resultCache: [...this.resultCache],
      callCountsThisTurn: [...this.callCountsThisTurn],
      log: this.log,
      tokensUsed: this.tokensUsed,
      budgetWarningSent: this.budgetWarningSent,
      pendingProposals: this.pendingProposals,
      escalatedCases: this.escalatedCases,
      proposalSequence: this.proposalSequence,
      caseSequence: this.caseSequence,
    };
  }

  /** Reconstruye una sesión desde su forma serializada. */
  static deserialize(data: SerializedSession): Session {
    const session = new Session(data.customerId, {
      id: data.id,
      maxIterations: data.maxIterations,
      tokenBudget: data.tokenBudget,
    });
    session.testCaseId = data.testCaseId;
    session.messages = data.messages;
    session.seenOrders = new Set(data.seenOrders);
    session.lookedUpOrderTotals = new Map(data.lookedUpOrderTotals);
    session.consultedPolicies = new Set(data.consultedPolicies);
    session.resultCache = new Map(data.resultCache);
    session.callCountsThisTurn = new Map(data.callCountsThisTurn);
    session.log = data.log;
    session.tokensUsed = data.tokensUsed;
    session.budgetWarningSent = data.budgetWarningSent;
    session.pendingProposals = data.pendingProposals;
    session.escalatedCases = data.escalatedCases;
    session.proposalSequence = data.proposalSequence;
    session.caseSequence = data.caseSequence;
    return session;
  }

  /**
   * Vista pública del estado (la que recibe la UI). Es una foto: copia las listas, así un evento `state`
   * no cambia después (las grabaciones dependen de eso para poder retroceder).
   */
  toState(): SessionState {
    const { cliente_id, nombre, pais, moneda } = this.customer;
    return {
      session_id: this.id,
      customer: { cliente_id, nombre, pais, moneda },
      max_iterations: this.maxIterations,
      token_budget: this.tokenBudget,
      tokens_used: this.tokensUsed,
      seen_orders: [...this.seenOrders],
      looked_up_orders: [...this.lookedUpOrderTotals.keys()],
      consulted_policies: [...this.consultedPolicies],
      pending_proposals: [...this.pendingProposals],
      escalated_cases: [...this.escalatedCases],
      log: [...this.log],
    };
  }
}
