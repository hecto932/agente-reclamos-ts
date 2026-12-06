// Arranque de la UI y conexión de los controles. Módulos ES nativos; el motor del agente viene compilado (./agent.js).
import { engine } from './agent.js';
import { bindApiKeyPanel, getUserApiKey, renderApiKeyPanel, renderConfigChips } from './byok.js';
import { escapeHtml, formatNumber, query, setHtml } from './dom.js';
import { bindDrawer, closeDrawer, closeOnBackdropClick, openDrawer } from './drawer.js';
import { bindIntro, showIntroOnce } from './intro.js';
import { bindPlayer, exitReplay, handleLiveEvent, liveOptions, onTurnFinished, startLive, startReplay, updateControls } from './player.js';
import { appendChatMessage, resetChat } from './render-flow.js';
import { renderMockData, renderTestCaseList } from './render-reference.js';
import { renderSessionState, resetLogView, updateMeters } from './render-session.js';
import { appState, resetFlowState } from './state.js';
import { bindTheme } from './theme.js';

/** Caso que se reproduce cuando la persona pide "un ejemplo" sin elegir cuál. Un test exige que su grabación haya aprobado. */
const DEFAULT_REPLAY_CASE = 'C1';

/** AbortController del mensaje en curso, o null. Lo cortan el botón Detener y Olvidar la key. */
let turnInProgress = null;

const cancelTurn = () => turnInProgress?.abort();

/** Mientras se envía, el botón Enviar deja su lugar a Detener. */
function showSending(isSending) {
  // Al terminar, Enviar solo vuelve si hay una sesión en vivo (durante una grabación sigue apagado).
  query('#send-button').disabled = isSending || !appState.session || Boolean(appState.replay);
  query('#send-button').hidden = isSending;
  query('#stop-button').hidden = !isSending;
}

function init() {
  appState.config = engine.getConfig();
  const customers = engine.listCustomers();
  Object.assign(appState, {
    customers,
    testCases: engine.listTestCases(),
    mockData: engine.getMockData(),
    replays: new Map(engine.listReplays().map((replay) => [replay.case_id, replay])),
  });
  renderConfigChips();
  renderApiKeyPanel();

  const customerOptions = customers
    .map((customer) => `<option value="${escapeHtml(customer.cliente_id)}">${escapeHtml(customer.nombre)} · ${escapeHtml(customer.pais)} (${escapeHtml(customer.cliente_id)})</option>`)
    .join('');
  setHtml(query('#customer-select'), customerOptions);
  const { config } = appState;
  query('#max-iterations-input').value = config.max_iterations;
  query('#max-iterations-input').max = config.max_iterations_limit;
  query('#token-budget-input').value = config.token_budget;
  query('#token-budget-input').max = config.max_token_budget;
  query('#message-input').maxLength = config.max_message_length;

  renderTestCaseList();
  renderMockData();
  updateMeters();
  updateControls();
}

// ---------- Sesión en vivo ----------

function startSession(customerId, testCase = null) {
  let session;
  try {
    session = engine.createSession({
      customer_id: customerId,
      max_iterations: Number(query('#max-iterations-input').value),
      token_budget: Number(query('#token-budget-input').value),
      test_case_id: testCase?.id,
    });
  } catch (error) {
    appendChatMessage('system', `No se pudo abrir la sesión: ${error.message}`);
    return;
  }

  exitReplay();
  appState.session = session;
  appState.systemPrompt = session.system_prompt;
  appState.activeTestCase = testCase;
  resetFlowState();
  resetLogView();
  startLive();
  query('#customer-select').value = customerId;

  resetChat();
  const caseNote = testCase ? ` Caso ${testCase.id}: ${testCase.name}.` : '';
  appendChatMessage('system', `Sesión ${session.session_id} abierta por el sistema para ${session.customer.nombre} (${session.customer.cliente_id}).${caseNote}`);
  if (!getUserApiKey()) appendChatMessage('system', 'Para enviar necesitas tu API key (botón rojo, arriba). Sin key, mira las grabaciones en Ejemplos.');
  query('#session-info').textContent = `Sesión ${session.session_id} · ${session.customer.nombre} · tope ${session.max_iterations} vueltas · ${formatNumber(session.token_budget)} tokens`;

  const input = query('#message-input');
  input.disabled = false;
  input.placeholder = 'Escribe como el cliente… (Enter envía, Shift+Enter salto de línea)';
  query('#send-button').disabled = false;
  input.value = testCase ? testCase.message : '';
  input.focus();

  renderTestCaseList();
  renderSessionState();
  showView('chat');
}

function showTypingIndicator() {
  const indicator = document.createElement('div');
  indicator.className = 'typing';
  setHtml(indicator, '<span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span>el agente está trabajando');
  query('#messages').append(indicator);
  return indicator;
}

async function sendMessage(text) {
  if (!appState.session || appState.replay || appState.isSending || !text.trim()) return;
  // Se revisa ANTES de dibujar el mensaje: una key pegada por error no llega a verse en el chat ni sale del navegador.
  const problem = engine.validateMessage(text);
  if (problem) {
    query('#message-input').value = '';
    appendChatMessage('system', problem);
    return;
  }
  appState.isSending = true;
  turnInProgress = new AbortController();
  showSending(true);
  query('#message-input').value = '';
  appendChatMessage('customer', text);
  const typingIndicator = showTypingIndicator();
  updateControls();

  try {
    const userApiKey = getUserApiKey();
    if (!userApiKey) openDrawer('key');
    // El motor llama a api.anthropic.com desde esta pestaña; la key no pasa por ningún otro servidor.
    await engine.sendMessage(appState.session.session_id, text, userApiKey, handleLiveEvent, { ...liveOptions(), signal: turnInProgress.signal });
  } catch (error) {
    handleLiveEvent({ type: 'error', message: error.message });
  } finally {
    typingIndicator.remove();
    appState.isSending = false;
    turnInProgress = null;
    showSending(false);
    onTurnFinished();
    if (!query('#drawer').open) query('#message-input').focus();
  }
}

// ---------- Ejemplos ----------

const openExamples = () => query('#examples-dialog').showModal();

function playReplay(caseId) {
  query('#examples-dialog').close();
  if (!startReplay(caseId)) return openExamples();
  showView('flow');
}

function tryLive(caseId) {
  const testCase = appState.testCases.find((candidate) => candidate.id === caseId);
  if (!testCase || appState.isSending) return;
  query('#examples-dialog').close();
  startSession(testCase.customer_id, testCase);
}

// ---------- Zonas en pantallas angostas ----------

function showView(view) {
  query('#workspace').dataset.view = view;
  for (const button of document.querySelectorAll('.view-switch [data-view]')) {
    button.setAttribute('aria-selected', String(button.dataset.view === view));
  }
  if (view === 'flow') query('#flow-unseen').hidden = true;
}

// ---------- Controles de la UI ----------

function bindControls() {
  query('#new-session-button').onclick = () => {
    closeDrawer();
    startSession(query('#customer-select').value);
  };

  query('#test-case-list').onclick = (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    if (button.dataset.action === 'replay') playReplay(button.dataset.case);
    if (button.dataset.action === 'live') tryLive(button.dataset.case);
  };

  // Botones de los estados vacíos (pueden aparecer más de una vez).
  document.addEventListener('click', (event) => {
    const action = event.target.closest('[data-action="open-examples"], [data-action="open-key"]')?.dataset.action;
    if (action === 'open-examples') openExamples();
    if (action === 'open-key') openDrawer('key');
  });

  query('#message-form').onsubmit = (event) => {
    event.preventDefault();
    sendMessage(query('#message-input').value);
  };
  query('#stop-button').onclick = cancelTurn;
  query('#message-input').onkeydown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendMessage(query('#message-input').value);
    }
  };

  query('#examples-button').onclick = openExamples;
  query('#examples-close-button').onclick = () => query('#examples-dialog').close();
  closeOnBackdropClick(query('#examples-dialog'));
  query('#key-status-button').onclick = () => openDrawer('key');
  query('#panel-button').onclick = () => openDrawer('session');
  query('.view-switch').onclick = (event) => {
    const button = event.target.closest('[data-view]');
    if (button) showView(button.dataset.view);
  };

  bindDrawer();
  bindApiKeyPanel({ onForget: cancelTurn });
  bindTheme();
  bindPlayer();
  bindIntro({
    onReplay: () => (appState.replays.has(DEFAULT_REPLAY_CASE) ? playReplay(DEFAULT_REPLAY_CASE) : openExamples()),
    onKey: () => {
      if (getUserApiKey()) return;
      openDrawer('key');
      query('#api-key-input').focus();
    },
  });
}

bindControls();
try {
  init();
  showIntroOnce();
} catch (error) {
  const alert = document.createElement('div');
  alert.className = 'alert critical startup';
  alert.textContent = `No se pudo iniciar la UI: ${error.message}`;
  document.body.prepend(alert);
}

