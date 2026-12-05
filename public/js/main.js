// Arranque de la UI y conexión de los controles. Módulos ES nativos; el motor del agente viene compilado (./agent.js).
import { engine } from './agent.js';
import { bindApiKeyPanel, getUserApiKey, renderApiKeyPanel, renderConfigChips } from './byok.js';
import { escapeHtml, formatNumber, query } from './dom.js';
import { bindIntro, showIntroOnce } from './intro.js';
import { appendChatMessage, handleAgentEvent } from './render-flow.js';
import { renderMockData, renderTestCaseList } from './render-reference.js';
import { renderSessionState, resetLogView, updateMeters } from './render-session.js';
import { appState, resetFlowState } from './state.js';

function init() {
  appState.config = engine.getConfig();
  const customers = engine.listCustomers();
  Object.assign(appState, { customers, testCases: engine.listTestCases(), mockData: engine.getMockData() });
  renderConfigChips();
  renderApiKeyPanel();

  query('#customer-select').innerHTML = customers
    .map((customer) => `<option value="${escapeHtml(customer.cliente_id)}">${escapeHtml(customer.nombre)} · ${escapeHtml(customer.pais)} (${escapeHtml(customer.cliente_id)})</option>`)
    .join('');
  const { config } = appState;
  query('#max-iterations-input').value = config.max_iterations;
  query('#max-iterations-input').max = config.max_iterations_limit;
  query('#token-budget-input').value = config.token_budget;
  query('#token-budget-input').max = config.max_token_budget;

  renderTestCaseList();
  renderMockData();
  updateMeters();
}

// ---------- Sesión ----------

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
    return alert(error.message);
  }

  appState.session = session;
  appState.systemPrompt = session.system_prompt;
  appState.activeTestCase = testCase;
  resetFlowState();
  resetLogView();
  query('#customer-select').value = customerId;

  query('#messages').innerHTML = '';
  query('#flow').innerHTML = '';
  const caseNote = testCase ? ` Caso ${testCase.id}: ${testCase.name}.` : '';
  appendChatMessage('system', `Sesión ${session.session_id} abierta por el sistema para ${session.customer.nombre} (${session.customer.cliente_id}).${caseNote}`);
  query('#session-info').innerHTML = `Sesión <b>${escapeHtml(session.session_id)}</b> · ${escapeHtml(session.customer.nombre)} · tope ${session.max_iterations} · ${formatNumber(session.token_budget)} tokens`;

  const input = query('#message-input');
  input.disabled = false;
  query('#send-button').disabled = false;
  input.value = testCase ? testCase.message : '';
  input.focus();

  renderTestCaseList();
  renderSessionState();
}

// ---------- Envío y streaming ----------

function showTypingIndicator() {
  const indicator = document.createElement('div');
  indicator.className = 'typing';
  indicator.textContent = 'el agente está trabajando';
  query('#messages').append(indicator);
  return indicator;
}

async function sendMessage(text) {
  if (!appState.session || appState.isSending || !text.trim()) return;
  appState.isSending = true;
  query('#send-button').disabled = true;
  query('#message-input').value = '';
  appendChatMessage('customer', text);
  const typingIndicator = showTypingIndicator();

  try {
    const userApiKey = getUserApiKey();
    if (!userApiKey) query('#key-panel').open = true;
    // El motor llama a api.anthropic.com desde esta pestaña; la key no pasa por ningún otro servidor.
    await engine.sendMessage(appState.session.session_id, text, userApiKey, handleAgentEvent);
  } catch (error) {
    handleAgentEvent({ type: 'error', message: error.message });
  } finally {
    typingIndicator.remove();
    appState.isSending = false;
    query('#send-button').disabled = false;
    query('#message-input').focus();
  }
}

// ---------- Controles de la UI ----------

function bindControls() {
  query('#new-session-button').onclick = () => startSession(query('#customer-select').value);

  query('#test-case-list').onclick = (event) => {
    const button = event.target.closest('[data-test-case]');
    if (!button || appState.isSending) return;
    const testCase = appState.testCases.find((candidate) => candidate.id === button.dataset.testCase);
    if (testCase) startSession(testCase.customer_id, testCase);
  };

  query('#message-form').onsubmit = (event) => {
    event.preventDefault();
    sendMessage(query('#message-input').value);
  };
  query('#message-input').onkeydown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendMessage(query('#message-input').value);
    }
  };

  query('#tabs').onclick = (event) => {
    const tabButton = event.target.closest('button[data-tab]');
    if (!tabButton) return;
    document.querySelectorAll('#tabs button').forEach((button) => button.classList.toggle('active', button === tabButton));
    document.querySelectorAll('.tab').forEach((tab) => tab.classList.toggle('active', tab.id === `tab-${tabButton.dataset.tab}`));
  };

  bindApiKeyPanel();
  bindIntro();
}

bindControls();
try {
  init();
  showIntroOnce();
} catch (error) {
  document.body.insertAdjacentHTML('afterbegin', `<div class="alert critical startup">No se pudo iniciar la UI: ${escapeHtml(error.message)}</div>`);
}
