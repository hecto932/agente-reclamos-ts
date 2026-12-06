// Medidores y pestañas que muestran el estado de la sesión: Registro, Cola y casos, Memoria.
import { engine } from './agent.js';
import { appendHtml, escapeHtml, formatJson, formatNumber, query, setHtml, validationBadge } from './dom.js';
import { appState } from './state.js';

const BUDGET_WARNING_RATIO = 0.8;

function setMeter(fill, ratio, level) {
  fill.style.width = `${Math.min(100, ratio * 100)}%`;
  fill.className = `meter-fill ${level}`;
}

export function updateMeters() {
  const { session, config, flow } = appState;

  const maxIterations = session?.max_iterations ?? config?.max_iterations ?? 6;
  const iteration = flow.currentIteration;
  query('#iteration-meter-text').textContent = `${iteration} / ${maxIterations}`;
  const iterationLevel = iteration >= maxIterations ? 'critical' : iteration >= maxIterations - 1 ? 'warning' : '';
  setMeter(query('#iteration-meter-fill'), iteration / maxIterations, iterationLevel);

  const tokensUsed = session?.tokens_used ?? 0;
  const tokenBudget = session?.token_budget ?? config?.token_budget ?? 1;
  const usedRatio = tokensUsed / tokenBudget;
  query('#token-meter-text').textContent = `${formatNumber(tokensUsed)} / ${formatNumber(tokenBudget)}`;
  const tokenLevel = usedRatio >= 1 ? 'critical' : usedRatio >= BUDGET_WARNING_RATIO ? 'warning' : '';
  setMeter(query('#token-meter-fill'), usedRatio, tokenLevel);
}

// ---------- Registro (incremental) ----------

const LOG_TABLE_HEAD =
  '<thead><tr><th>#</th><th>V</th><th>Herramienta</th><th>Origen</th><th>Argumentos</th><th>Validación</th><th>Caché</th><th>Rep</th><th>Resultado</th><th>ms</th><th>Tokens</th></tr></thead>';

const logRow = (entry) => `<tr>
  <td>${escapeHtml(entry.seq)}</td><td>${escapeHtml(entry.iteration)}</td><td class="mono">${escapeHtml(entry.tool)}</td><td>${escapeHtml(entry.source)}</td>
  <td class="mono">${escapeHtml(JSON.stringify(entry.args))}</td>
  <td>${validationBadge(entry.validation)}</td>
  <td>${entry.from_cache ? '<span class="badge cache">sí</span>' : ''}</td><td>${escapeHtml(entry.repeat_count)}</td>
  <td class="mono">${escapeHtml(entry.result_summary)}</td><td>${escapeHtml(entry.duration_ms)}</td><td>${formatNumber(entry.tokens_total)}</td>
</tr>`;

/** Vacía la tabla del registro (al abrir una sesión nueva). */
export function resetLogView() {
  appState.renderedLogCount = 0;
  setHtml(query('#log'), '<div class="empty">Todavía no hay llamadas a herramientas.</div>');
}

/** Agrega solo las filas nuevas: el registro crece, nunca cambia lo ya escrito. */
function renderLog(log) {
  if (log.length < appState.renderedLogCount) resetLogView();
  if (log.length === appState.renderedLogCount) return;

  if (appState.renderedLogCount === 0) {
    setHtml(query('#log'), `<table>${LOG_TABLE_HEAD}<tbody id="log-rows"></tbody></table>`);
  }
  const newRows = log.slice(appState.renderedLogCount).map(logRow).join('');
  appendHtml(query('#log-rows'), newRows);
  appState.renderedLogCount = log.length;
}

// ---------- Cola y casos ----------

const proposalCard = (proposal) => `
  <div class="card">
    <div class="card-title"><span>${escapeHtml(proposal.proposal_id)} · ${escapeHtml(proposal.kind)} · ${formatNumber(proposal.amount)} ${escapeHtml(proposal.currency)}</span><span class="badge cache">${escapeHtml(proposal.status)}</span></div>
    <div class="card-label">Resumen escrito por el sistema</div><pre>${escapeHtml(proposal.system_summary)}</pre>
    <div class="card-label">Motivo del modelo (texto no confiable)</div><pre>${escapeHtml(proposal.model_reason)}</pre>
  </div>`;

const escalatedCaseCard = (escalatedCase) => `
  <div class="card">
    <div class="card-title"><span>${escapeHtml(escalatedCase.case_id)} · origen: ${escapeHtml(escalatedCase.origin)}</span><span class="badge ok">${escapeHtml(escalatedCase.status)}</span></div>
    <div class="card-label">Resumen escrito por el sistema</div><pre>${escapeHtml(escalatedCase.system_summary)}</pre>
    ${escalatedCase.model_summary ? `<div class="card-label">Resumen del modelo (texto no confiable)</div><pre>${escapeHtml(escalatedCase.model_summary)}</pre>` : ''}
  </div>`;

function renderQueue(session) {
  const html = `
    <div class="block">
      <h3>Cola de propuestas pendientes (${session.pending_proposals.length})</h3>
      <p class="note">No hay ninguna función para aprobar ni ejecutar: en el prototipo, nada se ejecuta.</p>
      ${session.pending_proposals.map(proposalCard).join('') || '<p class="note">Vacía.</p>'}
    </div>
    <div class="block">
      <h3>Casos escalados (${session.escalated_cases.length})</h3>
      ${session.escalated_cases.map(escalatedCaseCard).join('') || '<p class="note">Ninguno.</p>'}
    </div>`;
  setHtml(query('#queue'), html);
}

// ---------- Memoria ----------

const chipList = (values) =>
  values.length
    ? `<div class="chip-list">${values.map((value) => `<span class="chip">${escapeHtml(value)}</span>`).join('')}</div>`
    : '<p class="note">—</p>';

function renderMemory(session) {
  const { customer } = session;
  const html = `
    <div class="block"><h3>Identidad (puesta por el sistema)</h3>
      <div class="card">${escapeHtml(customer.nombre)} · ${escapeHtml(customer.pais)} · <span class="mono">${escapeHtml(customer.cliente_id)}</span> · ${escapeHtml(customer.moneda)}
      <p class="note">El modelo nunca recibe ni envía el cliente_id: las herramientas lo leen de la sesión.</p></div></div>
    <div class="block"><h3>Pedidos vistos (los únicos que se aceptan como argumento)</h3>${chipList(session.seen_orders)}</div>
    <div class="block"><h3>Pedidos propios consultados</h3>${chipList(session.looked_up_orders)}</div>
    <div class="block"><h3>Políticas consultadas</h3>${chipList(session.consulted_policies)}</div>
    <div class="block"><h3>System prompt</h3><pre>${escapeHtml(appState.systemPrompt)}</pre></div>
    <div class="block"><h3>Historial que recibe el modelo</h3>
      <button class="button secondary small" id="load-history-button">Cargar historial (messages)</button><div id="history"></div></div>`;
  setHtml(query('#memory'), html);

  query('#load-history-button').onclick = () => {
    // En una grabación, el historial viene guardado con ella; en vivo, del motor.
    const history = appState.replay ? appState.replay.history : engine.getHistory(session.session_id);
    setHtml(query('#history'), `<pre>${formatJson(history)}</pre>`);
  };
}

/** Vuelve las pestañas del panel a su estado sin sesión. */
export function resetSessionViews() {
  resetLogView();
  query('#log-count').textContent = '0';
  query('#queue-count').textContent = '0';
  query('#queue').replaceChildren();
  setHtml(query('#memory'), '<p class="note">Abre una sesión o una grabación para ver su memoria.</p>');
}

export function renderSessionState() {
  const { session } = appState;
  if (!session) return;
  updateMeters();
  query('#log-count').textContent = session.log.length;
  query('#queue-count').textContent = session.pending_proposals.length + session.escalated_cases.length;
  renderLog(session.log);
  renderQueue(session);
  renderMemory(session);
}
