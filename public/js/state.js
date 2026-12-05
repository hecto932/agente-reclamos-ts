// Estado de la UI. Un solo objeto compartido por todos los módulos.

const emptyFlowState = () => ({
  /** Contenedor del turno actual en la pestaña Flujo. */
  turnBody: null,
  /** Caja de la vuelta actual y su paso "Decidir". */
  iterationBox: null,
  decideStep: null,
  currentIteration: 0,
});

export const appState = {
  config: null,
  customers: [],
  testCases: [],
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
