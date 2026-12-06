// Motor del agente que corre en el NAVEGADOR: sesiones, mensajes y datos de referencia, sin servidor.
// La UI (public/js) lo usa a través del bundle public/build/engine.js (scripts/build-web.ts).
//
// Por qué en el navegador: la API key es del visitante y debe ir solo a api.anthropic.com.
// En un producto real, el bucle y los controles correrían en el servidor; aquí los datos son ficticios
// y la key es de quien prueba, así que no hay nada que proteger de esa persona.
import type Anthropic from '@anthropic-ai/sdk';
import type { AgentEvent } from '../agent/events.js';
import { processMessage, type ProcessOptions } from '../agent/loop.js';
import type { ClaudeModel } from '../agent/model.js';
import { Session, type SerializedSession } from '../agent/session.js';
import { buildSystemPrompt } from '../agent/system-prompt.js';
import { CONFIG } from '../config.js';
import { CUSTOMERS, ORDERS, POLICY, PRIOR_CLAIMS, SHIPMENTS, isCustomerId } from '../domain/mock-data.js';
import { evaluateCase } from '../evaluation/evaluate.js';
import { TEST_CASES, TEST_CASES_BY_ID, toPublicTestCase } from '../evaluation/test-cases.js';
import { containsApiKey, isValidApiKey, redactApiKeys } from '../server/security.js';
import { TOOLS } from '../tools/catalog.js';
import { createBrowserModel } from './browser-model.js';
import { REPLAYS } from './replays/index.js';
import type { Replay, ReplaySummary } from './replays/types.js';

export interface EngineOptions {
  /** Crea el modelo para un mensaje con la key del visitante. Por defecto, el SDK desde el navegador. */
  createModel?: (apiKey: string) => ClaudeModel;
  /** Grabaciones disponibles. Por defecto, las de src/web/replays. */
  replays?: readonly Replay[];
}

export interface CreateSessionInput {
  customer_id: unknown;
  max_iterations?: unknown;
  token_budget?: unknown;
  test_case_id?: unknown;
}

/** Lee un entero dentro de [min, max]; si no es válido devuelve undefined (se usa el valor por defecto). */
function integerInRange(value: unknown, min: number, max: number): number | undefined {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
}

/** Lee un número positivo y lo limita a `max`; si no es válido devuelve undefined. */
function positiveNumberUpTo(value: unknown, max: number): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, max) : undefined;
}

/**
 * Por qué un mensaje del cliente no se puede enviar, o null si está bien.
 * La UI lo consulta ANTES de dibujar el mensaje; sendMessage lo vuelve a exigir.
 */
function messageProblem(text: string): string | null {
  if (!text.trim()) return 'texto vacío';
  // Una key pegada por error en el chat viajaría a la API como contenido y quedaría en el historial y en pantalla.
  if (containsApiKey(text)) return 'Tu mensaje parece contener una API key: no se envió. Bórrala del mensaje; la key va solo en la pestaña "API key".';
  if (text.length > CONFIG.MAX_MESSAGE_LENGTH) {
    return `El mensaje es muy largo (${text.length} caracteres; el máximo es ${CONFIG.MAX_MESSAGE_LENGTH}). Acórtalo y envíalo de nuevo.`;
  }
  return null;
}

const MOCK_DATA = {
  orders: Object.values(ORDERS),
  shipments: Object.values(SHIPMENTS),
  prior_claims: PRIOR_CLAIMS,
  policy: POLICY,
  tools: TOOLS.map((tool) => ({ name: tool.name, description: tool.description, permission: tool.permission, schema: tool.schema })),
};
const PUBLIC_TEST_CASES = TEST_CASES.map(toPublicTestCase);
const CUSTOMER_LIST = Object.values(CUSTOMERS);

/** Si la grabación terminó con una evaluación, si aprobó. */
function replayPassed(replay: Replay): boolean | null {
  const evaluation = replay.events.find((event) => event.type === 'evaluation');
  return evaluation ? Boolean((evaluation.evaluation as { passed?: boolean }).passed) : null;
}

export function createEngine(options: EngineOptions = {}) {
  const createModel = options.createModel ?? createBrowserModel;
  const replays = options.replays ?? REPLAYS;
  /** Sesiones de esta pestaña. Al recargar la página se pierden (como la key, que vive solo en memoria). */
  const sessions = new Map<string, Session>();

  function sessionOrFail(sessionId: string): Session {
    const session = sessions.get(sessionId);
    if (!session) throw new Error('sesión no encontrada');
    return session;
  }

  return {
    getConfig() {
      return {
        model: CONFIG.MODEL,
        max_iterations: CONFIG.MAX_ITERATIONS,
        max_iterations_limit: CONFIG.MAX_ITERATIONS_LIMIT,
        token_budget: CONFIG.TOKEN_BUDGET,
        max_token_budget: CONFIG.MAX_TOKEN_BUDGET,
        max_message_length: CONFIG.MAX_MESSAGE_LENGTH,
        repeat_threshold: CONFIG.REPEAT_THRESHOLD,
        today: CONFIG.TODAY,
        commit: CONFIG.DEPLOYED_COMMIT,
        repository_url: CONFIG.REPOSITORY_URL,
      };
    },

    /** Único validador del formato de la key: la UI lo usa para no duplicar la expresión. */
    isValidApiKey: (value: unknown): boolean => isValidApiKey(value),

    /** Por qué un mensaje no se puede enviar (vacío, con una API key adentro o demasiado largo), o null. */
    validateMessage: (text: string): string | null => messageProblem(text),

    listCustomers: () => CUSTOMER_LIST,
    listTestCases: () => PUBLIC_TEST_CASES,
    getMockData: () => MOCK_DATA,

    /** Casos que tienen una grabación para reproducir sin API key. */
    listReplays(): ReplaySummary[] {
      return replays.map((replay) => ({
        case_id: replay.case_id,
        model: replay.model,
        recorded_at: replay.recorded_at,
        passed: replayPassed(replay),
      }));
    },

    /** La grabación completa de un caso, o null si no hay. */
    getReplay(caseId: string): Replay | null {
      return replays.find((replay) => replay.case_id === caseId) ?? null;
    },

    /** Abre una sesión. La identidad del cliente la fija el sistema; el modelo nunca la recibe. */
    createSession(input: CreateSessionInput) {
      if (!isCustomerId(input.customer_id)) throw new Error('customer_id inválido');
      const session = new Session(input.customer_id, {
        maxIterations: integerInRange(input.max_iterations, 1, CONFIG.MAX_ITERATIONS_LIMIT),
        tokenBudget: positiveNumberUpTo(input.token_budget, CONFIG.MAX_TOKEN_BUDGET),
      });
      if (typeof input.test_case_id === 'string' && TEST_CASES_BY_ID.has(input.test_case_id)) {
        session.testCaseId = input.test_case_id;
      }
      sessions.set(session.id, session);
      return { ...session.toState(), system_prompt: buildSystemPrompt(session), test_case_id: session.testCaseId };
    },

    /** Historial crudo que recibe el modelo (para ver bloques tool_use / tool_result). */
    getHistory(sessionId: string): Anthropic.Messages.MessageParam[] {
      return sessionOrFail(sessionId).messages;
    },

    /** Forma serializada de la sesión (para inspeccionarla o probar qué se guarda). */
    exportSession(sessionId: string): SerializedSession {
      return sessionOrFail(sessionId).serialize();
    },

    /**
     * Procesa un mensaje del cliente y emite los eventos del bucle.
     * La key se usa solo para crear el modelo de ESTE mensaje: no se guarda en la sesión ni en el motor.
     * Lanza un error si el mensaje no se puede procesar (sin key, texto vacío o con una key adentro, sesión ocupada…).
     */
    async sendMessage(
      sessionId: string,
      text: string,
      apiKey: string | null,
      onEvent: (event: AgentEvent) => void,
      processOptions: ProcessOptions = {},
    ): Promise<void> {
      const session = sessionOrFail(sessionId);
      const trimmedText = text.trim();
      const problem = messageProblem(trimmedText);
      if (problem) throw new Error(problem);

      const trimmedKey = apiKey?.trim() ?? '';
      if (!trimmedKey) throw new Error('Pon tu API key de Anthropic (botón de la key, arriba a la derecha) para conversar.');
      if (!isValidApiKey(trimmedKey)) throw new Error('La API key debe empezar con sk-ant- y tener un formato válido.');
      // processMessage pone y quita session.busy; aquí se rechaza antes para no emitir eventos.
      if (session.busy) throw new Error('la sesión está procesando otro mensaje');

      try {
        const isFirstMessage = session.messages.length === 0;
        const turn = await processMessage(session, trimmedText, createModel(trimmedKey), onEvent, processOptions);
        // Si la sesión se abrió desde un caso de prueba, se evalúa el primer mensaje.
        const testCase = session.testCaseId ? TEST_CASES_BY_ID.get(session.testCaseId) : undefined;
        if (testCase && isFirstMessage) onEvent({ type: 'evaluation', evaluation: evaluateCase(testCase, session, turn) });
      } catch (error) {
        onEvent({ type: 'error', message: redactApiKeys((error as Error).message ?? String(error)) });
        onEvent({ type: 'state', state: session.toState() });
      }
    },
  };
}

export type Engine = ReturnType<typeof createEngine>;
