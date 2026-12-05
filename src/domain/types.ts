// Tipos de los datos simulados de la tienda (sección 4 de la arquitectura).
// Los nombres de los campos quedan en español porque son los que el modelo recibe en los resultados de herramientas.

export type CustomerId = 'CLI-001' | 'CLI-002' | 'CLI-003';
export type Currency = 'COP' | 'PEN' | 'MXN';

export interface Customer {
  cliente_id: CustomerId;
  nombre: string;
  pais: 'Colombia' | 'Perú' | 'México';
  moneda: Currency;
  ciudad: string;
}

export interface OrderItem {
  sku: string;
  nombre: string;
  cantidad: number;
  precio_unitario: number;
}

export interface Order {
  numero_pedido: string;
  cliente_id: CustomerId;
  fecha_compra: string;
  estado: 'retenido' | 'en_transito' | 'entregado';
  fecha_entrega: string | null;
  productos: OrderItem[];
  total: number;
  moneda: Currency;
}

export interface Shipment {
  numero_pedido: string;
  estado_envio: 'retenido_en_bodega' | 'en_transito' | 'demorado' | 'entregado';
  transportadora: string;
  fecha_estimada_original: string;
  fecha_estimada_actual: string;
  ultima_novedad: string;
}

export interface PriorClaim {
  id_reclamo: string;
  cliente_id: CustomerId;
  fecha: string;
  numero_pedido: string;
  motivo: string;
  resolucion: string;
}

/** Tema de política → reglas en texto. */
export type Policy = Record<string, string[]>;
