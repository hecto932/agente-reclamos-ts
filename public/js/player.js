// Reproductor del flujo: decide QUÉ paso se muestra y CUÁNDO, en tres modos.
//   live       en vivo: los pasos aparecen con un ritmo mínimo, así la ráfaga de herramientas también se ve.
//   live-step  en vivo, paso a paso: cada paso espera a "Siguiente" y el agente no vuelve a llamar a Claude
//              hasta que la persona avanza (engine.sendMessage → beforeIteration).
//   replay     una grabación real, sin API key: reproducir, pausar, avanzar, retroceder y cambiar la velocidad.
import { engine } from './agent.js';
import { query } from './dom.js';
import { CASE_LESSONS, STEP_LABELS, narrate } from './narration.js';
import { applyChatEffect, appendChatMessage, markCurrent, renderStep, resetChat, resetFlow, setPhase } from './render-flow.js';
import { renderTestCaseList } from './render-reference.js';
import { renderSessionState, resetLogView, resetSessionViews, updateMeters } from './render-session.js';
import { appState } from './state.js';
import { createTimeline, phaseOf, readingTime, snapshotAt, timelineFromEvents } from './timeline.js';

/** Separación mínima entre pasos en vivo (ms). */
const LIVE_GAP_MS = 550;
/** Cuánto se ve la fase "Ejecutar" antes de pasar a "Observar" (ms, a 1×). */
const EXECUTE_PHASE_MS = 600;
const IDLE_NARRATION = 'La narración explica cada paso a medida que ocurre.';

const player = {
  mode: 'idle',
  timeline: createTimeline(),
  /** Cuántos pasos se están mostrando. */
  shown: 0,
  speed: 1,
  playing: false,
  timer: null,
  phaseTimer: null,
  lastRevealAt: 0,
  /** En paso a paso: libera al agente para la siguiente llamada a Claude. */
  releaseGate: null,
  /** Sesión al empezar la grabación (para retroceder). */
  initialSession: null,
};

const steps = () => player.timeline.steps;
const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isLive = () => player.mode === 'live' || player.mode === 'live-step';

function clearTimers() {
  clearTimeout(player.timer);
  clearTimeout(player.phaseTimer);
  player.timer = null;
}

// ---------- Narración y controles ----------

function setNarration(step, text = narrate(step)) {
  const box = query('#narration');
  box.dataset.kind = step?.kind ?? '';
  query('#narration-kind').textContent = step ? (STEP_LABELS[step.kind] ?? '') : '';
  query('#narration-text').textContent = text;
  box.classList.remove('is-changed');
  void box.offsetWidth; // reinicia la animación de entrada
  box.classList.add('is-changed');
}

function nextButtonLabel() {
  const pending = player.shown < steps().length;
  if (player.mode === 'replay') return { text: 'Siguiente paso', enabled: pending };
  if (pending) return { text: 'Siguiente paso', enabled: true };
  if (player.releaseGate) return { text: 'Siguiente vuelta: llamar a Claude', enabled: true };
  if (appState.isSending) return { text: 'Esperando a Claude…', enabled: false };
  return { text: steps().length ? 'Fin del turno' : 'Envía un mensaje', enabled: false };
}

const MODE_LABELS = {
  idle: () => 'En espera',
  live: () => 'En vivo',
  'live-step': () => 'En vivo · paso a paso',
  replay: () => `Grabación · ${appState.activeTestCase?.id ?? ''} ${appState.activeTestCase?.name ?? ''}`.trim(),
};

export function updateControls() {
  const total = steps().length;
  query('#player').dataset.mode = player.mode;
  query('#mode-label').textContent = MODE_LABELS[player.mode]();

  query('#player-counter').textContent =
    player.mode === 'idle' ? '' : player.mode === 'live' ? `${total} paso(s)` : `Paso ${player.shown} de ${total}`;
  query('#player-progress-fill').style.width = `${total ? (player.shown / total) * 100 : 0}%`;
  query('#player-back-button').disabled = player.shown === 0;
  query('#player-restart-button').disabled = player.shown === 0;

  const playButton = query('#player-play-button');
  const atEnd = player.shown >= total;
  query('#player-play-icon').setAttribute('href', player.playing ? '#icon-pause' : atEnd ? '#icon-restart' : '#icon-play');
  playButton.setAttribute('aria-label', player.playing ? 'Pausar' : atEnd ? 'Ver de nuevo' : 'Reproducir');

  const next = nextButtonLabel();
  query('#player-next-label').textContent = next.text;
  query('#player-next-button').disabled = !next.enabled;
  for (const button of document.querySelectorAll('.speed button')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.speed) === player.speed));
  }
}

/** En pantallas angostas, avisa con un punto que hay pasos nuevos en la zona "Flujo". */
function notifyUnseen() {
  const workspace = query('#workspace');
  const flowHidden = workspace.dataset.view === 'chat' && window.matchMedia('(max-width: 960px)').matches;
  query('#flow-unseen').hidden = !flowHidden;
}

// ---------- Mostrar pasos ----------

/** Aplica el paso a la vista: tarjeta, chat, medidores, sesión, diagrama y narración. */
function revealStep(index, { animate, quiet = false }) {
  const step = steps()[index];
  renderStep(step, index, { animate });
  applyChatEffect(step, { withCustomerMessage: player.mode === 'replay' });

  if (step.kind === 'turn') appState.flow.currentIteration = 0;
  if (step.kind === 'decide') appState.flow.currentIteration = step.iteration;
  if (step.response && appState.session) appState.session.tokens_used = step.response.tokens_used;
  if (step.state) {
    appState.session = step.state;
    renderSessionState();
  }
  if (step.kind === 'evaluation' && isLive()) {
    appState.testCaseResults.set(step.evaluation.case_id, step.evaluation.passed);
    renderTestCaseList();
  }
  updateMeters();
  if (step.kind === 'cut') query('#iteration-meter-fill').className = 'meter-fill critical';
  if (quiet) return;

  clearTimeout(player.phaseTimer);
  const phase = phaseOf(step);
  if (step.kind === 'execute' && animate && !prefersReducedMotion()) {
    // Primero "Ejecutar" y después "Observar": el resultado vuelve al modelo.
    setPhase('execute');
    player.phaseTimer = setTimeout(() => setPhase('observe'), EXECUTE_PHASE_MS / player.speed);
  } else if (phase) {
    setPhase(phase);
  }
  markCurrent(index);
  setNarration(step);
}

function revealNext() {
  if (player.shown >= steps().length) return;
  revealStep(player.shown, { animate: true });
  player.shown++;
  player.lastRevealAt = Date.now();
  notifyUnseen();
  updateControls();
}

/** Redibuja desde cero los primeros `count` pasos, sin animación (retroceder en una grabación). */
function rebuild(count) {
  clearTimers();
  resetFlow();
  resetChat();
  appendChatMessage('system', `Grabación del caso ${appState.activeTestCase.id}: ${appState.activeTestCase.name} · ${appState.session.customer.nombre}`);
  appState.session = structuredClone(player.initialSession);
  appState.flow.currentIteration = 0;
  resetLogView();
  for (let index = 0; index < count; index++) revealStep(index, { animate: false, quiet: true });
  renderSessionState();
  player.shown = count;

  const snapshot = snapshotAt(steps(), count);
  setPhase(snapshot.phase);
  if (count) {
    markCurrent(count - 1);
    setNarration(steps()[count - 1]);
  } else {
    query('#flow-scroll').scrollTop = 0;
    setNarration(null, `${CASE_LESSONS[appState.activeTestCase.id] ?? ''} Pulsa reproducir o → para avanzar.`.trim());
  }
  updateControls();
}

// ---------- En vivo ----------

function scheduleLive() {
  if (player.mode !== 'live' || player.timer || player.shown >= steps().length) return;
  const wait = prefersReducedMotion() ? 0 : Math.max(0, player.lastRevealAt + LIVE_GAP_MS - Date.now());
  player.timer = setTimeout(() => {
    player.timer = null;
    revealNext();
    scheduleLive();
  }, wait);
}

/** Empieza (o reinicia) el modo en vivo al abrir una sesión. */
export function startLive() {
  clearTimers();
  releaseGate();
  appState.replay = null;
  player.mode = query('#step-mode-toggle').checked ? 'live-step' : 'live';
  player.timeline = createTimeline();
  player.shown = 0;
  player.playing = false;
  resetFlow({ showEmptyState: true });
  setNarration(null, 'Escribe como cliente y pulsa Enviar: aquí se explicará cada paso del agente.');
  updateControls();
}

/** Recibe cada evento del bucle (callback de engine.sendMessage). */
export function handleLiveEvent(event) {
  const change = player.timeline.push(event);
  if (!change) return;
  const step = steps()[change.index];
  const alreadyShown = change.index < player.shown;

  if (change.change === 'updated' && alreadyShown) {
    // La respuesta del modelo completa la tarjeta "Decidir" que ya se ve.
    renderStep(step, change.index);
    if (step.response && appState.session) appState.session.tokens_used = step.response.tokens_used;
    updateMeters();
    if (change.index === player.shown - 1) setNarration(step);
  } else if (change.change === 'state' && alreadyShown) {
    appState.session = step.state;
    renderSessionState();
  } else if (change.change === 'added' && player.mode === 'live-step' && step.kind === 'turn') {
    revealNext(); // el mensaje recién escrito se ve de inmediato
  }
  if (player.mode === 'live') scheduleLive();
  updateControls();
}

function releaseGate() {
  const release = player.releaseGate;
  player.releaseGate = null;
  release?.();
}

/** Opciones para engine.sendMessage: en paso a paso, el agente espera antes de cada nueva vuelta. */
export function liveOptions() {
  return {
    beforeIteration: () => {
      if (player.mode !== 'live-step') return Promise.resolve();
      return new Promise((resolve) => {
        player.releaseGate = resolve;
        updateControls();
      });
    },
  };
}

/** Al terminar el mensaje (respuesta, corte o error). */
export function onTurnFinished() {
  releaseGate();
  if (player.mode === 'live') scheduleLive();
  updateControls();
}

export function setStepMode(enabled) {
  if (!isLive()) return;
  player.mode = enabled ? 'live-step' : 'live';
  if (!enabled) {
    releaseGate();
    scheduleLive();
  }
  updateControls();
}

// ---------- Grabaciones ----------

export function startReplay(caseId) {
  const replay = engine.getReplay(caseId);
  if (!replay) return false;
  clearTimers();
  releaseGate();
  player.mode = 'replay';
  player.timeline = timelineFromEvents(replay.events);
  player.initialSession = replay.session;
  player.playing = !prefersReducedMotion();
  appState.replay = replay;
  appState.activeTestCase = appState.testCases.find((testCase) => testCase.id === caseId) ?? { id: caseId, name: '' };
  appState.session = structuredClone(replay.session);
  appState.systemPrompt = replay.session.system_prompt;

  const input = query('#message-input');
  input.value = '';
  input.disabled = true;
  input.placeholder = 'Estás viendo una grabación. Sal de ella para escribir.';
  query('#send-button').disabled = true;
  query('#session-info').textContent = `Grabación · ${replay.model} · ${new Date(replay.recorded_at).toLocaleDateString('es-MX')}`;

  rebuild(0);
  renderTestCaseList();
  scheduleReplay();
  return true;
}

function scheduleReplay() {
  clearTimeout(player.timer);
  player.timer = null;
  if (!player.playing) return updateControls();
  if (player.shown >= steps().length) {
    player.playing = false;
    return updateControls();
  }
  const delay = player.shown === 0 ? 900 : readingTime(steps()[player.shown - 1]) / player.speed;
  player.timer = setTimeout(() => {
    revealNext();
    scheduleReplay();
  }, delay);
  updateControls();
}

export function exitReplay() {
  if (player.mode !== 'replay') return;
  clearTimers();
  player.mode = 'idle';
  player.playing = false;
  player.timeline = createTimeline();
  player.shown = 0;
  appState.replay = null;
  appState.session = null;
  appState.activeTestCase = null;
  appState.flow.currentIteration = 0;
  resetChat({ showEmptyState: true });
  resetFlow({ showEmptyState: true });
  resetSessionViews();
  const input = query('#message-input');
  input.placeholder = 'Abre una sesión o elige un ejemplo para escribir…';
  query('#session-info').textContent = 'Sin sesión abierta.';
  setNarration(null, IDLE_NARRATION);
  renderTestCaseList();
  updateMeters();
  updateControls();
}

// ---------- Controles ----------

export function next() {
  if (player.mode === 'replay') {
    player.playing = false;
    revealNext();
    return scheduleReplay();
  }
  if (player.mode !== 'live-step') return;
  if (player.shown < steps().length) revealNext();
  else releaseGate();
  updateControls();
}

export function back() {
  if (player.mode !== 'replay' || player.shown === 0) return;
  player.playing = false;
  rebuild(player.shown - 1);
}

export function restart() {
  if (player.mode !== 'replay') return;
  player.playing = false;
  rebuild(0);
}

export function togglePlay() {
  if (player.mode !== 'replay') return;
  if (player.playing) {
    player.playing = false;
    return scheduleReplay();
  }
  if (player.shown >= steps().length) rebuild(0);
  player.playing = true;
  scheduleReplay();
}

export function setSpeed(speed) {
  player.speed = speed;
  if (player.mode === 'replay') scheduleReplay();
  updateControls();
}

/** Botones y atajos de teclado (← → espacio Inicio) del reproductor. */
export function bindPlayer() {
  query('#player-next-button').onclick = next;
  query('#player-back-button').onclick = back;
  query('#player-restart-button').onclick = restart;
  query('#player-play-button').onclick = togglePlay;
  query('#player-exit-button').onclick = exitReplay;
  for (const button of document.querySelectorAll('.speed button')) button.onclick = () => setSpeed(Number(button.dataset.speed));
  query('#step-mode-toggle').onchange = (event) => setStepMode(event.target.checked);

  document.addEventListener('keydown', (event) => {
    if (player.mode !== 'replay' && player.mode !== 'live-step') return;
    if (event.target.closest('input, textarea, select, dialog[open]') || document.querySelector('dialog[open]')) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === ' ' && event.target.closest('button')) return; // el botón ya responde a su espacio
    const actions = { ArrowRight: next, ArrowLeft: back, ' ': togglePlay, Home: restart };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  });
  updateControls();
}
