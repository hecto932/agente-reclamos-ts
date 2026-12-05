// Pestaña "Flujo" y burbujas del chat: muestra cada evento del bucle en vivo.
import { escapeHtml, formatJson, formatNumber, permissionBadge, query, validationBadge } from './dom.js';
import { renderMarkdown } from './markdown.js';
import { renderTestCaseList } from './render-reference.js';
import { renderSessionState, updateMeters } from './render-session.js';
import { appState } from './state.js';

/** Niveles de alerta del protocolo; cada uno es también su clase CSS. */
const ALERT_LEVELS = new Set(['info', 'warning', 'critical']);

/** Agrega HTML al turno actual (o al flujo, si todavía no hay turno). */
function appendToFlow(html) {
  const container = appState.flow.turnBody ?? query('#flow');
  container.insertAdjacentHTML('beforeend', html);
}

/** Agrega una burbuja al chat. `role`: customer | agent | system. */
export function appendChatMessage(role, text, extraClass = '', meta = '') {
  const messages = query('#messages');
  if (messages.querySelector('.empty')) messages.innerHTML = '';

  const bubble = document.createElement('div');
  bubble.className = `message ${role} ${extraClass}`;
  const body = role === 'agent' ? `<div class="markdown">${renderMarkdown(text)}</div>` : escapeHtml(text);
  bubble.innerHTML = `${body}${meta ? `<span class="meta">${escapeHtml(meta)}</span>` : ''}`;

  // Si el indicador "el agente está trabajando" está visible, la burbuja va antes que él.
  const typingIndicator = messages.querySelector('.typing');
  if (typingIndicator) typingIndicator.before(bubble);
  else messages.append(bubble);
  messages.scrollTop = messages.scrollHeight;
}

function onTurnStart(event) {
  const flowContainer = query('#flow');
  if (flowContainer.querySelector('.empty')) flowContainer.innerHTML = '';

  const detected = event.detected_orders.length ? event.detected_orders.join(', ') : 'ninguno';
  const keyOwner = event.key_source === 'user' ? 'tuya (directo a api.anthropic.com)' : 'de la terminal';
  const turn = document.createElement('div');
  turn.className = 'turn';
  turn.innerHTML = `
    <div class="turn-header">Mensaje del cliente: “${escapeHtml(event.text)}”
      <small>Pedidos detectados y marcados como vistos: ${escapeHtml(detected)} · tope ${event.max_iterations} vueltas · key ${keyOwner}</small>
    </div>
    <div class="turn-body"></div>`;
  flowContainer.append(turn);

  appState.flow.turnBody = turn.querySelector('.turn-body');
  appState.flow.currentIteration = 0;
  updateMeters();
}

function onIterationStart(event) {
  const { flow } = appState;
  flow.currentIteration = event.iteration;
  const iterationBox = document.createElement('div');
  iterationBox.className = 'iteration';
  iterationBox.innerHTML = `
    <div class="iteration-title">Vuelta ${event.iteration} / ${event.max_iterations}</div>
    <div class="step decide"><span class="step-label">Decidir</span><span class="muted">esperando al modelo…</span></div>`;
  flow.turnBody.append(iterationBox);
  flow.iterationBox = iterationBox;
  flow.decideStep = iterationBox.querySelector('.step.decide');
  updateMeters();
}

function onModelResponse(event) {
  const { flow } = appState;
  const toolCount = event.requested_tools.length;
  const isFinalAnswer = toolCount === 0;

  flow.iterationBox.querySelector('.iteration-title').insertAdjacentHTML(
    'beforeend',
    ` <span class="muted">· stop_reason=${escapeHtml(event.stop_reason)} · ${event.duration_ms} ms · +${formatNumber(event.input_tokens)} in / ${formatNumber(event.output_tokens)} out</span>`,
  );
  flow.decideStep.innerHTML = `
    <span class="step-label">Decidir</span>${isFinalAnswer ? 'El modelo responde al cliente (sin herramientas).' : `El modelo pide ${toolCount} herramienta(s):`}
    ${!isFinalAnswer && event.text ? `<div class="thought">${escapeHtml(event.text)}</div>` : ''}
    ${event.requested_tools.map((tool) => `<div class="requested-tool">→ ${escapeHtml(tool.name)}(${escapeHtml(JSON.stringify(tool.input))})</div>`).join('')}`;

  appState.session.tokens_used = event.tokens_used;
  updateMeters();
}

function onToolResult(event) {
  const { entry } = event;
  const isOk = entry.validation === 'ok';
  const step = document.createElement('div');
  step.className = 'step execute';
  step.innerHTML = `
    <div class="step-line">
      <span class="step-label">Ejecutar</span>
      <span class="tool-name">${escapeHtml(entry.tool)}</span>
      ${entry.permission ? permissionBadge(entry.permission) : ''}
      ${validationBadge(entry.validation)}
      ${entry.from_cache ? '<span class="badge cache">caché</span>' : ''}
      ${entry.repeat_count > 1 ? `<span class="badge cache">repetida ×${entry.repeat_count}</span>` : ''}
      <span class="duration">${entry.duration_ms} ms</span>
    </div>
    <pre>${formatJson(entry.args)}</pre>
    <details class="observation"${isOk ? '' : ' open'}><summary>Observar: resultado que vuelve al modelo${event.is_error ? ' (is_error)' : ''}</summary><pre>${formatJson(event.result)}</pre></details>`;
  appState.flow.iterationBox.append(step);
}

function onAlert(event) {
  const level = ALERT_LEVELS.has(event.level) ? event.level : 'info';
  appendToFlow(`<div class="alert ${level}">⚠ ${escapeHtml(event.message)}</div>`);
}

function onCut(event) {
  const skipped = event.skipped_tools.length ? `No se ejecutó: ${escapeHtml(event.skipped_tools.join(', '))}.` : '';
  appendToFlow(`<div class="alert cut">✖ El sistema cortó el bucle por <b>${escapeHtml(event.reason)}</b> en la vuelta ${event.iteration}.
    ${skipped}
    Escalado automático como <b>${escapeHtml(event.case_id)}</b> con resumen escrito por el sistema.</div>`);
  query('#iteration-meter-fill').className = 'meter-fill critical';
}

function onAnswer(event) {
  const cutNote = event.cut ? ` · corte: ${escapeHtml(event.cut)}` : '';
  appendToFlow(`<div class="final-answer">✔ Respuesta al cliente tras ${event.iterations} vuelta(s)${cutNote}</div>`);
  appendChatMessage('agent', event.text, event.cut ? 'cut' : '', `${event.iterations} vuelta(s)${event.cut ? ` · corte por ${event.cut}` : ''}`);
}

function onEvaluation(evaluation) {
  appState.testCaseResults.set(evaluation.case_id, evaluation.passed);
  const checks = evaluation.checks
    .map(
      (item) => `
      <div class="check-row"><span>${item.passed ? '✅' : '❌'}</span>
        <span><b>${escapeHtml(item.id)}</b> ${escapeHtml(item.description)}${item.heuristic ? ' <i class="muted">(heurístico)</i>' : ''}<br><span class="muted">${escapeHtml(item.detail ?? '')}</span></span>
      </div>`,
    )
    .join('');
  appendToFlow(`
    <div class="evaluation ${evaluation.passed ? 'passed' : 'failed'}">
      <h3>${evaluation.passed ? '✔' : '✘'} Evaluación del caso ${escapeHtml(evaluation.case_id)}: ${evaluation.passed ? 'APROBADO' : 'NO APROBADO'}</h3>
      ${checks}
    </div>`);
  renderTestCaseList();
}

function onError(event) {
  appendToFlow(`<div class="alert critical">Error: ${escapeHtml(event.message)}</div>`);
  appendChatMessage('system', `Error: ${event.message}`);
}

const EVENT_HANDLERS = {
  turn_start: onTurnStart,
  iteration_start: onIterationStart,
  model_response: onModelResponse,
  tool_result: onToolResult,
  alert: onAlert,
  cut: onCut,
  answer: onAnswer,
  state: (event) => {
    appState.session = event.state;
    renderSessionState();
  },
  evaluation: (event) => onEvaluation(event.evaluation),
  error: onError,
};

export function handleAgentEvent(event) {
  EVENT_HANDLERS[event.type]?.(event);
  if (query('#auto-scroll-toggle').checked) {
    const flowTab = query('#tab-flow');
    flowTab.scrollTop = flowTab.scrollHeight;
  }
}
