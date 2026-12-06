// Estado de la UI. Un solo objeto compartido por todos los módulos.

const emptyFlowState = () => ({
  /** Vuelta que se está mostrando (para el medidor). */
  currentIteration: 0,
});

export const appState = {
  config: null,
  customers: [],
  testCases: [],
  /** id del caso → resumen de su grabación (engine.listReplays). */
  replays: new Map(),
  /** La grabación que se está reproduciendo, o null. */
  replay: null,
  mockData: null,
  /** SessionState que manda el servidor. */
  session: null,
  systemPrompt: '',
  activeTestCase: null,
  isSending: false,
  /** id del caso → aprobado en la última corrida. */
  testCaseResults: new Map(),
  flow: emptyFlowState(),
  /** Filas del registro que ya están en la tabla (para agregar solo las nuevas). */
  renderedLogCount: 0,
};

export function resetFlowState() {
  appState.flow = emptyFlowState();
}
