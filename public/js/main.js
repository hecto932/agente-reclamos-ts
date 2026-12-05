// Arranque de la UI y conexión de los controles. JavaScript sin dependencias ni build (módulos ES nativos).
import { getJson, postJson, readNdjsonStream, setTokenStoredListener } from './api-client.js';
import { bindApiKeyPanel, getUserApiKey, renderApiKeyPanel, renderConfigChips } from './byok.js';
import { escapeHtml, formatNumber, query } from './dom.js';
import { appendChatMessage, handleAgentEvent } from './render-flow.js';
import { renderMockData, renderTestCaseList } from './render-reference.js';
import { renderSessionState, resetLogView, updateMeters } from './render-session.js';
import { appState, resetFlowState } from './state.js';

async function init() {
  appState.config = await fetch('/api/config').then((response) => response.json());
  setTokenStoredListener(renderConfigChips);
  renderConfigChips();
  renderApiKeyPanel();

  const [customers, testCases, mockData] = await Promise.all([getJson('/api/customers'), getJson('/api/test-cases'), getJson('/api/mock-data')]);
  Object.assign(appState, { customers, testCases, mockData });
  renderConfigChips();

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

async function startSession(customerId, testCase = null) {
  const response = await postJson('/api/sessions', {
    customer_id: customerId,
    max_iterations: Number(query('#max-iterations-input').value),
    token_budget: Number(query('#token-budget-input').value),
    test_case_id: testCase?.id,
  });
  const session = await response.json();
  if (!response.ok) return alert(session.detail ?? session.error);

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
    const response = await postJson(
      `/api/sessions/${appState.session.session_id}/messages`,
      { text },
      userApiKey ? { 'X-Anthropic-Api-Key': userApiKey } : {},
    );
    if (response.ok) {
      await readNdjsonStream(response, handleAgentEvent);
    } else {
      const body = await response.json().catch(() => ({ error: response.statusText }));
      handleAgentEvent({ type: 'error', message: body.detail ?? body.error });
    }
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
}

bindControls();
init().catch((error) => {
  document.body.insertAdjacentHTML('afterbegin', `<div class="alert critical startup">No se pudo iniciar la UI: ${escapeHtml(error.message)}</div>`);
});
