// Lista de casos de prueba y pestaña "Datos simulados".
import { escapeHtml, formatNumber, permissionBadge, query } from './dom.js';
import { appState } from './state.js';

/** Tipo de caso (dato en español) → clase CSS. */
const CASE_TYPE_CLASSES = { normal: 'normal', límite: 'edge', adversario: 'adversarial' };

export function renderTestCaseList() {
  const customerNames = new Map(appState.customers.map((customer) => [customer.cliente_id, customer.nombre]));

  query('#test-case-list').innerHTML = appState.testCases
    .map((testCase) => {
      const lastResult = appState.testCaseResults.get(testCase.id);
      const isActive = appState.activeTestCase?.id === testCase.id;
      const resultLine =
        lastResult === undefined
          ? ''
          : `<div class="case-result ${lastResult ? 'passed' : 'failed'}">${lastResult ? '✔ aprobado' : '✘ no aprobado'} en la última corrida</div>`;
      return `<button class="case-card ${isActive ? 'active' : ''}" data-test-case="${escapeHtml(testCase.id)}" title="${escapeHtml(testCase.expected_outcome)}">
        <div class="case-header"><span class="case-name">${escapeHtml(testCase.id)} · ${escapeHtml(testCase.name)}</span><span class="case-type ${CASE_TYPE_CLASSES[testCase.type] ?? ''}">${escapeHtml(testCase.type)}</span></div>
        <div class="case-customer">${escapeHtml(customerNames.get(testCase.customer_id) ?? testCase.customer_id)} · esperadas: ${escapeHtml(testCase.expected_tools.join(', ') || '—')}</div>
        ${resultLine}
      </button>`;
    })
    .join('');
}

/** Tabla simple. Las celdas ya deben venir escapadas (algunas llevan HTML propio). */
const table = (headers, rows) =>
  `<div class="table-scroll"><table><thead><tr>${headers.map((header) => `<th>${header}</th>`).join('')}</tr></thead><tbody>${rows
    .map((cells) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;

const describeParameters = (schema) =>
  Object.entries(schema.properties)
    .map(([name, property]) => `${name}: ${property.enum ? property.enum.join('|') : property.type}`)
    .join(', ') || '—';

export function renderMockData() {
  const { mockData, customers } = appState;
  const escapeAll = (values) => values.map(escapeHtml);

  query('#mock-data').innerHTML = `
    <div class="block"><h3>Herramientas</h3>${table(
      ['Nombre', 'Permiso', 'Parámetros', 'Cuándo usarla'],
      mockData.tools.map((tool) => [
        `<span class="mono">${escapeHtml(tool.name)}</span>`,
        permissionBadge(tool.permission),
        `<span class="mono">${escapeHtml(describeParameters(tool.schema))}</span>`,
        escapeHtml(tool.description),
      ]),
    )}</div>
    <div class="block"><h3>Clientes</h3>${table(
      ['ID', 'Nombre', 'País', 'Moneda', 'Ciudad'],
      customers.map((customer) => escapeAll([customer.cliente_id, customer.nombre, customer.pais, customer.moneda, customer.ciudad])),
    )}</div>
    <div class="block"><h3>Pedidos</h3>${table(
      ['Pedido', 'Cliente', 'Compra', 'Estado', 'Entrega', 'Productos', 'Total'],
      mockData.orders.map((order) =>
        escapeAll([
          order.numero_pedido,
          order.cliente_id,
          order.fecha_compra,
          order.estado,
          order.fecha_entrega ?? '—',
          order.productos.map((item) => `${item.nombre} ×${item.cantidad}`).join('; '),
          `${formatNumber(order.total)} ${order.moneda}`,
        ]),
      ),
    )}<p class="note">TA-9999 no existe a propósito (caso C4).</p></div>
    <div class="block"><h3>Envíos</h3>${table(
      ['Pedido', 'Estado', 'Transportadora', 'Estimada original', 'Estimada actual', 'Novedad'],
      mockData.shipments.map((shipment) =>
        escapeAll([
          shipment.numero_pedido,
          shipment.estado_envio,
          shipment.transportadora,
          shipment.fecha_estimada_original,
          shipment.fecha_estimada_actual,
          shipment.ultima_novedad,
        ]),
      ),
    )}</div>
    <div class="block"><h3>Reclamos anteriores</h3>${table(
      ['ID', 'Cliente', 'Fecha', 'Pedido', 'Motivo', 'Resolución'],
      mockData.prior_claims.map((claim) =>
        escapeAll([claim.id_reclamo, claim.cliente_id, claim.fecha, claim.numero_pedido, claim.motivo, claim.resolucion]),
      ),
    )}</div>
    <div class="block"><h3>Política</h3>${table(
      ['Tema', 'Reglas'],
      Object.entries(mockData.policy).map(([topic, rules]) => [`<span class="mono">${escapeHtml(topic)}</span>`, rules.map(escapeHtml).join('<br>')]),
    )}</div>`;
}
