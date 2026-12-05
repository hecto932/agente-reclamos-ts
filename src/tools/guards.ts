// Controles en el código (sección 5 de la arquitectura).
// Ninguno depende de que el modelo "se porte bien".
import type { ValidationCode } from '../agent/events.js';
import type { Session } from '../agent/session.js';

// ---------- 5.1 Números de pedido ----------

const ORDER_NUMBER_IN_TEXT = /\bTA[\s-]?(\d{4})\b/gi;
const ORDER_NUMBER_EXACT = /^TA[\s-]?(\d{4})$/i;

const canonicalOrderNumber = (digits: string) => `TA-${digits}`;

/** Extrae y normaliza a TA-#### todos los números de pedido de un texto, sin repetidos y en orden de aparición. */
export function extractOrderNumbers(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(ORDER_NUMBER_IN_TEXT)) found.add(canonicalOrderNumber(match[1]));
  return [...found];
}

/** Normaliza un argumento numero_pedido ("ta 1002", "TA-1002") → "TA-1002". null si no tiene formato válido. */
export function normalizeOrderNumber(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = ORDER_NUMBER_EXACT.exec(value.trim());
  return match ? canonicalOrderNumber(match[1]) : null;
}

/**
 * Marca como "vistos" los pedidos que aparecen en un texto confiable
 * (mensaje del cliente o resultado de herramienta). El texto del modelo NUNCA se pasa aquí.
 * Devuelve solo los que no se habían visto antes.
 */
export function markOrdersAsSeen(session: Session, trustedText: string): string[] {
  const newlySeen: string[] = [];
  for (const orderNumber of extractOrderNumbers(trustedText)) {
    if (session.seenOrders.has(orderNumber)) continue;
    session.seenOrders.add(orderNumber);
    newlySeen.push(orderNumber);
  }
  return newlySeen;
}

// ---------- 5.1 Validación de esquema ----------

export interface SchemaProperty {
  type: 'string' | 'number';
  enum?: readonly string[];
  description?: string;
}

export interface SimpleSchema {
  type: 'object';
  properties: Record<string, SchemaProperty>;
  required: readonly string[];
  additionalProperties: false;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isMissing = (value: unknown) => value === undefined || value === null || value === '';

/** Valida tipos, obligatorios, enums y que no haya campos extra. Devuelve el error o null. */
export function validateSchema(schema: SimpleSchema, input: unknown): string | null {
  if (!isPlainObject(input)) return 'la entrada debe ser un objeto';

  for (const field of Object.keys(input)) {
    if (!Object.hasOwn(schema.properties, field)) return `campo no permitido: ${field}`;
  }
  for (const field of schema.required) {
    if (isMissing(input[field])) return `falta el campo obligatorio: ${field}`;
  }
  for (const [field, property] of Object.entries(schema.properties)) {
    const value = input[field];
    if (value === undefined) continue;
    if (property.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) return `${field} debe ser número`;
    if (property.type === 'string' && typeof value !== 'string') return `${field} debe ser texto`;
    if (property.enum && !property.enum.includes(value as string)) return `${field} debe ser uno de: ${property.enum.join(', ')}`;
  }
  return null;
}

// ---------- 5.4 Repetición ----------

/**
 * Clave estable de una llamada: herramienta + argumentos con llaves ordenadas.
 * Se ordena por código de carácter (no por locale) para que la clave sea igual en cualquier máquina.
 */
export function buildCallKey(toolName: string, args: Record<string, unknown>): string {
  const sortedArgs = Object.fromEntries(Object.keys(args).sort().map((key) => [key, args[key]]));
  return `${toolName}:${JSON.stringify(sortedArgs)}`;
}

// ---------- 5.3 Resumen escrito por el sistema ----------

/** Códigos que no cuentan como rechazo: la herramienta corrió, solo que no encontró el dato. */
const NOT_A_REJECTION = new Set<ValidationCode>(['ok', 'pedido_no_encontrado', 'tema_no_encontrado']);

/**
 * Resumen para quien aprueba o atiende el caso. Se arma SOLO con datos estructurados
 * de la sesión, nunca con texto libre del modelo (mitigación contra inyección).
 */
export function buildSystemSummary(session: Session, extraFields: Record<string, string | number> = {}): string {
  const { cliente_id, nombre, pais } = session.customer;

  let modelCalls = 0;
  let rejectedCalls = 0;
  for (const entry of session.log) {
    if (entry.source !== 'modelo') continue;
    modelCalls++;
    if (!NOT_A_REJECTION.has(entry.validation)) rejectedCalls++;
  }

  const lines = [
    `Cliente: ${cliente_id} (${nombre}, ${pais})`,
    `Pedidos consultados: ${[...session.lookedUpOrderTotals.keys()].join(', ') || 'ninguno'}`,
    `Políticas consultadas: ${[...session.consultedPolicies].join(', ') || 'ninguna'}`,
    `Llamadas a herramientas: ${modelCalls} (rechazadas por validación: ${rejectedCalls})`,
    ...Object.entries(extraFields).map(([label, value]) => `${label}: ${value}`),
  ];
  return lines.join('\n');
}

const MAX_SUMMARY_LENGTH = 140;

/** Recorta un resultado a una línea legible para el registro. */
export function summarizeResult(result: unknown): string {
  const text = JSON.stringify(result) ?? 'undefined';
  return text.length > MAX_SUMMARY_LENGTH ? `${text.slice(0, MAX_SUMMARY_LENGTH - 3)}...` : text;
}

/** Quita acentos y pasa a minúsculas ("Daños" → "danos"). */
export function normalizeText(text: string): string {
  // NFD separa "ñ" en "n" + tilde combinable; \p{M} quita esas marcas combinables.
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}
