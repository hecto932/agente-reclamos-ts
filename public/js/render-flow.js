// Zona "Flujo del agente": el diagrama del bucle y la línea de tiempo de pasos; y las burbujas del chat.
// Recibe PASOS ya armados por timeline.js. Qué paso se muestra y cuándo lo decide player.js.
import { escapeHtml, formatJson, formatNumber, permissionBadge, query, setHtml, validationBadge } from './dom.js';
import { renderMarkdown } from './markdown.js';

const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#icon-${name}" /></svg>`;

/** Estados vacíos originales del HTML, para restaurarlos al salir de una grabación o cerrar la sesión. */
const emptyStates = {};
function rememberEmptyState(selector, key) {
  emptyStates[key] ??= query(selector)?.cloneNode(true);
}

// ---------- Chat ----------

/** Agrega una burbuja al chat. `role`: customer | agent | system. */
export function appendChatMessage(role, text, extraClass = '', meta = '') {
  const messages = query('#messages');
  rememberEmptyState('#chat-empty', 'chat');
  messages.querySelector('#chat-empty')?.remove();

  const bubble = document.createElement('div');
  bubble.className = `message ${role} ${extraClass}`.trim();
  const body = role === 'agent' ? `<div class="markdown">${renderMarkdown(text)}</div>` : escapeHtml(text);
  setHtml(bubble, `${body}${meta ? `<span class="meta">${escapeHtml(meta)}</span>` : ''}`);

  // Si el indicador "el agente está trabajando" está visible, la burbuja va antes que él.
  const typingIndicator = messages.querySelector('.typing');
  if (typingIndicator) typingIndicator.before(bubble);
  else messages.append(bubble);
  messages.scrollTop = messages.scrollHeight;
}

/** Vacía el chat; con `showEmptyState`, vuelve a mostrar las instrucciones de inicio. */
export function resetChat({ showEmptyState = false } = {}) {
  rememberEmptyState('#chat-empty', 'chat');
  const messages = query('#messages');
  messages.replaceChildren();
  if (showEmptyState && emptyStates.chat) messages.append(emptyStates.chat.cloneNode(true));
}

/** Lo que un paso agrega al chat: el mensaje del cliente (solo en grabaciones), la respuesta, los errores. */
export function applyChatEffect(step, { withCustomerMessage }) {
  if (step.kind === 'turn' && withCustomerMessage) appendChatMessage('customer', step.text);
  if (step.kind === 'answer') {
    const meta = `${step.iterations} vuelta(s)${step.cut ? ` · corte por ${step.cut}` : ''}`;
    appendChatMessage('agent', step.text, step.cut ? 'cut' : '', meta);
  }
  if (step.kind === 'error') appendChatMessage('system', `Error: ${step.message}`);
}

// ---------- Diagrama del bucle ----------

export function setPhase(phase) {
  query('#loop-diagram').dataset.phase = phase;
}

// ---------- Línea de tiempo ----------

/** Encabezado de una tarjeta. `label` es fijo; `meta` ya viene escapado por quien lo arma (lleva etiquetas propias). */
const header = (label, meta = '') =>
  `<div class="flow-card-header"><span class="step-label">${label}</span>${meta ? `<span class="step-meta">${meta}</span>` : ''}</div>`;

function turnHtml(step) {
  const orders = step.detected_orders.length ? escapeHtml(step.detected_orders.join(', ')) : 'ninguno';
  return header('Mensaje del cliente', `pedidos vistos: ${orders} · tope ${escapeHtml(step.max_iterations)} vueltas`) +
    `<p class="quote">“${escapeHtml(step.text)}”</p>`;
}

function decideHtml(step) {
  if (step.pending) {
    return header('Decidir', `vuelta ${escapeHtml(step.iteration)} / ${escapeHtml(step.max_iterations)}`) +
      '<div class="thinking"><span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span>esperando a Claude…</div>';
  }
  const { response } = step;
  const meta = `vuelta ${escapeHtml(step.iteration)} / ${escapeHtml(step.max_iterations)} · ${escapeHtml(response.duration_ms)} ms · +${formatNumber(response.input_tokens)} in / ${formatNumber(response.output_tokens)} out`;
  const tools = response.requested_tools;
  if (!tools.length) return header('Decidir', meta) + '<p class="step-text">Claude responde al cliente, sin pedir herramientas.</p>';
  return header('Decidir', meta) +
    `<p class="step-text">Claude pide ${tools.length} herramienta(s):</p>` +
    `<ul class="requested-tools">${tools.map((tool) => `<li class="requested-tool">→ <b>${escapeHtml(tool.name)}</b>(${escapeHtml(JSON.stringify(tool.input))})</li>`).join('')}</ul>` +
    (response.text ? `<p class="thought">${escapeHtml(response.text)}</p>` : '');
}

function executeHtml(step) {
  const { entry } = step;
  const isOk = entry.validation === 'ok';
  const meta = [
    `<span class="tool-name">${escapeHtml(entry.tool)}</span>`,
    entry.permission ? permissionBadge(entry.permission) : '',
    validationBadge(entry.validation),
    entry.from_cache ? '<span class="badge cache">caché</span>' : '',
    entry.repeat_count > 1 ? `<span class="badge cache">repetida ×${escapeHtml(entry.repeat_count)}</span>` : '',
    `${escapeHtml(entry.duration_ms)} ms`,
  ].filter(Boolean).join(' ');
  return header('Ejecutar', meta) +
    `<pre>${formatJson(entry.args)}</pre>` +
    `<details class="observation"${isOk ? '' : ' open'}><summary>${icon('observe')}Observar: lo que vuelve a Claude${step.is_error ? ' (is_error)' : ''}</summary><pre>${formatJson(step.result)}</pre></details>`;
}

function cutHtml(step) {
  const skipped = step.skipped_tools.length ? ` No se ejecutó: ${escapeHtml(step.skipped_tools.join(', '))}.` : '';
  return header('Corte del sistema', `vuelta ${escapeHtml(step.iteration)}`) +
    `<p class="step-text">El sistema cortó el bucle por <b>${escapeHtml(step.reason)}</b>.${skipped} Escalado como <b>${escapeHtml(step.case_id)}</b> con un resumen escrito por el sistema.</p>`;
}

function answerHtml(step) {
  // Vista previa en texto plano: sin las marcas de markdown (la respuesta completa está en el chat).
  const plain = step.text.replace(/\*\*|__|[`#>]/g, '').replace(/\s+/g, ' ').trim();
  const preview = plain.length > 180 ? `${plain.slice(0, 180)}…` : plain;
  return header('Respuesta al cliente', `tras ${escapeHtml(step.iterations)} vuelta(s)${step.cut ? ` · corte: ${escapeHtml(step.cut)}` : ''}`) +
    `<p class="step-text">${escapeHtml(preview)}</p>`;
}

function evaluationHtml(step) {
  const { evaluation } = step;
  const checks = evaluation.checks
    .map(
      (item) => `<div class="check-row"><span class="check-mark ${item.passed ? 'passed' : 'failed'}">${item.passed ? '✔' : '✘'}</span>
        <span><b>${escapeHtml(item.id)}</b> ${escapeHtml(item.description)}${item.heuristic ? ' <i class="muted">(heurístico)</i>' : ''}${item.detail ? `<br><span class="muted">${escapeHtml(item.detail)}</span>` : ''}</span></div>`,
    )
    .join('');
  return `<h3>${evaluation.passed ? '✔' : '✘'} Evaluación del caso ${escapeHtml(evaluation.case_id)}: ${evaluation.passed ? 'APROBADO' : 'NO APROBADO'}</h3>${checks}`;
}

/** Ícono, clases y contenido de cada tipo de paso. */
const STEP_VIEWS = {
  turn: (step) => ({ icon: 'turn', html: turnHtml(step) }),
  decide: (step) => ({ icon: 'decide', html: decideHtml(step), classes: step.pending ? 'is-pending' : '' }),
  execute: (step) => ({ icon: 'execute', html: executeHtml(step), classes: step.entry.validation === 'ok' ? '' : 'is-error' }),
  alert: (step) => ({ icon: 'alert', html: header('Aviso') + `<p class="step-text">${escapeHtml(step.message)}</p>`, classes: step.level === 'critical' ? 'critical' : '' }),
  cut: (step) => ({ icon: 'cut', html: cutHtml(step) }),
  answer: (step) => ({ icon: 'answer', html: answerHtml(step) }),
  evaluation: (step) => ({ icon: 'evaluation', html: evaluationHtml(step), cardClasses: `evaluation ${step.evaluation.passed ? 'passed' : 'failed'}` }),
  error: (step) => ({ icon: 'alert', html: header('Error') + `<p class="step-text">${escapeHtml(step.message)}</p>` }),
};

/** Vacía la línea de tiempo; con `showEmptyState`, vuelve a mostrar la explicación inicial. */
export function resetFlow({ showEmptyState = false } = {}) {
  rememberEmptyState('.flow-empty', 'flow');
  const flow = query('#flow');
  flow.replaceChildren();
  if (showEmptyState && emptyStates.flow) flow.append(emptyStates.flow.cloneNode(true));
  setPhase('idle');
}

/** Dibuja el paso `index` (o lo actualiza si ya está). `animate`: entra con animación. */
export function renderStep(step, index, { animate = false } = {}) {
  rememberEmptyState('.flow-empty', 'flow');
  const flow = query('#flow');
  flow.querySelector('.flow-empty')?.remove();

  const view = STEP_VIEWS[step.kind]?.(step);
  if (!view) return;
  let item = flow.querySelector(`[data-index="${index}"]`);
  const isNew = !item;
  if (isNew) {
    // Cada vuelta empieza con un separador "Vuelta n de m".
    if (step.kind === 'decide') {
      const divider = document.createElement('li');
      divider.className = 'flow-step iteration';
      setHtml(divider, `<span class="flow-marker"></span><div class="iteration-label">Vuelta ${escapeHtml(step.iteration)} de ${escapeHtml(step.max_iterations)}</div>`);
      flow.append(divider);
    }
    item = document.createElement('li');
    item.dataset.index = index;
    flow.append(item);
  }
  item.className = ['flow-step', step.kind, view.classes, isNew && animate ? 'is-new' : ''].filter(Boolean).join(' ');
  setHtml(item, `<span class="flow-marker">${icon(view.icon)}</span><div class="${['flow-card', view.cardClasses].filter(Boolean).join(' ')}">${view.html}</div>`);
}

/** Resalta el paso actual y lo trae a la vista. */
export function markCurrent(index, { scroll = true } = {}) {
  const flow = query('#flow');
  flow.querySelectorAll('.is-current').forEach((item) => item.classList.remove('is-current'));
  const item = flow.querySelector(`[data-index="${index}"]`);
  if (!item) return;
  item.classList.add('is-current');
  if (scroll) item.scrollIntoView({ block: 'nearest' });
}
