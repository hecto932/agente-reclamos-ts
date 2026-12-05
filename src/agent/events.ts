// Tipos compartidos por el bucle, las herramientas, la API y la UI.
// Las claves viajan tal cual en el stream NDJSON hacia la UI (snake_case).
// Los valores que lee una persona (códigos, estados, motivos) siguen en español.
import type { Currency, Customer, CustomerId } from '../domain/types.js';

export type Permission = 'read' | 'write' | 'human_approval';

/** Resultado de los controles de la sección 5 para una llamada a herramienta. */
export type ValidationCode =
  | 'ok'
  | 'herramienta_inexistente'
  | 'argumentos_invalidos'
  | 'numero_pedido_no_visto'
  | 'rechazo_propiedad' // el pedido existe pero es de otro cliente
  | 'pedido_no_encontrado'
  | 'tema_no_encontrado'
  | 'monto_fuera_de_rango';

/** Por qué el sistema cortó el bucle antes de que el modelo respondiera. */
export type CutReason = 'tope_vueltas' | 'presupuesto' | 'repeticion';

/** Quién originó una llamada a herramienta o un escalamiento. */
export type CallSource = 'modelo' | 'sistema';

/** Una entrada del registro: una por cada llamada a herramienta (sección 5.5). */
export interface LogEntry {
  seq: number;
  timestamp: string;
  session_id: string;
  iteration: number;
  tool: string;
  permission: Permission | null;
  args: Record<string, unknown>;
  validation: ValidationCode;
  from_cache: boolean;
  /** Cuántas veces se pidió esta misma llamada en el mensaje actual. */
  repeat_count: number;
  result_summary: string;
  duration_ms: number;
  tokens_total: number;
  source: CallSource;
}

export type CompensationKind = 'cupon' | 'reembolso';

export interface Proposal {
  proposal_id: string;
  session_id: string;
  customer_id: CustomerId;
  kind: CompensationKind;
  amount: number;
  currency: Currency;
  /** Texto del modelo: NO confiable, se guarda aparte del resumen. */
  model_reason: string;
  /** Resumen escrito por el sistema con datos estructurados. */
  system_summary: string;
  status: 'pendiente_aprobacion';
  timestamp: string;
}

export interface EscalatedCase {
  case_id: string;
  session_id: string;
  customer_id: CustomerId;
  origin: 'modelo' | CutReason;
  model_summary: string | null;
  system_summary: string;
  status: 'abierto';
  timestamp: string;
}

export interface SessionState {
  session_id: string;
  customer: Pick<Customer, 'cliente_id' | 'nombre' | 'pais' | 'moneda'>;
  max_iterations: number;
  token_budget: number;
  tokens_used: number;
  seen_orders: string[];
  looked_up_orders: string[];
  consulted_policies: string[];
  pending_proposals: Proposal[];
  escalated_cases: EscalatedCase[];
  log: LogEntry[];
}

/** Una herramienta que el modelo pidió en un bloque tool_use. */
export interface RequestedTool {
  id: string;
  name: string;
  input: unknown;
}

/** Eventos que el bucle emite para que la UI (o la terminal) muestre el flujo. */
export type AgentEvent =
  | { type: 'turn_start'; text: string; detected_orders: string[]; max_iterations: number; key_source: KeySource }
  | { type: 'iteration_start'; iteration: number; max_iterations: number }
  | {
      type: 'model_response';
      iteration: number;
      stop_reason: string | null;
      text: string;
      requested_tools: RequestedTool[];
      input_tokens: number;
      output_tokens: number;
      tokens_used: number;
      token_budget: number;
      duration_ms: number;
    }
  | { type: 'tool_result'; iteration: number; entry: LogEntry; result: unknown; is_error: boolean }
  | { type: 'alert'; level: 'info' | 'warning' | 'critical'; message: string }
  | { type: 'cut'; reason: CutReason; iteration: number; case_id: string; skipped_tools: string[] }
  | { type: 'answer'; text: string; iterations: number; cut: CutReason | null }
  | { type: 'state'; state: SessionState }
  | { type: 'evaluation'; evaluation: unknown }
  | { type: 'error'; message: string };

export type EmitEvent = (event: AgentEvent) => void;

/** De dónde sale la API key: del servidor o del usuario (BYOK). Nunca la key misma. */
export type KeySource = 'server' | 'user';
