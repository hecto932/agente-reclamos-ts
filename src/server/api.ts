// API del agente (rutas /api/*). El mismo manejador corre en local (local-server.ts) y en Vercel (vercel.ts).
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AgentEvent } from '../agent/events.js';
import { processMessage } from '../agent/loop.js';
import type { ClaudeModel, ModelFactory } from '../agent/model.js';
import { Session } from '../agent/session.js';
import { buildSystemPrompt } from '../agent/system-prompt.js';
import { CONFIG, getAuthConfig, type AuthConfig } from '../config.js';
import { CUSTOMERS, ORDERS, POLICY, PRIOR_CLAIMS, SHIPMENTS, isCustomerId } from '../domain/mock-data.js';
import { evaluateCase } from '../evaluation/evaluate.js';
import { TEST_CASES, TEST_CASES_BY_ID, toPublicTestCase } from '../evaluation/test-cases.js';
import { TOOLS } from '../tools/catalog.js';
import { issueToken, parseBearerHeader, safeEqual, verifyToken } from './auth.js';
import { findConfigProblems } from './config-check.js';
import { HttpError, getClientIp, getHeader, readJsonBody, resolveApiPath, sendJson, startNdjsonStream } from './http.js';
import { API_KEY_PATTERN, redactApiKeys } from './security.js';
import type { SessionStore } from './session-store.js';

export type RequestHandler = (request: IncomingMessage, response: ServerResponse) => Promise<void>;

export interface ApiOptions {
  createModel: ModelFactory;
  store: SessionStore;
  /** Por defecto se lee del entorno (ACCESS_CODE, AUTH_TOKEN_SECRET, AUTH_TOKEN_TTL_MINUTES). */
  auth?: AuthConfig;
  /** Si el servidor tiene su propia ANTHROPIC_API_KEY. Por defecto se lee del entorno. */
  hasServerKey?: () => boolean;
  /** Si corre desplegado: exige ACCESS_CODE y Redis. Por defecto, true cuando Vercel define VERCEL. */
  isDeployed?: boolean;
}

/** Intentos de canje del código por IP y por ventana. */
const MAX_TOKEN_ATTEMPTS = 10;
const TOKEN_ATTEMPT_WINDOW_SECONDS = 60;

interface RouteContext {
  request: IncomingMessage;
  response: ServerResponse;
  /** Segmentos variables de la ruta, por ejemplo { sessionId }. */
  params: Record<string, string>;
  auth: AuthConfig;
  /** Problemas de configuración (vacío salvo en GET /api/config, la única ruta que atiende con problemas). */
  configProblems: string[];
}

interface Route {
  method: 'GET' | 'POST';
  /** Ruta con segmentos variables (":sessionId"). */
  path: string;
  /** Las rutas públicas no piden token. */
  isPublic?: boolean;
  handle(context: RouteContext): Promise<void> | void;
}

/** Compara una ruta con un patrón tipo /api/sessions/:sessionId y devuelve los parámetros, o null. */
function matchPath(pattern: string, path: string): Record<string, string> | null {
  const patternParts = pattern.split('/').filter(Boolean);
  const pathParts = path.split('/').filter(Boolean);
  if (patternParts.length !== pathParts.length) return null;

  const params: Record<string, string> = {};
  for (let index = 0; index < patternParts.length; index++) {
    const patternPart = patternParts[index];
    if (!patternPart.startsWith(':')) {
      if (patternPart !== pathParts[index]) return null;
      continue;
    }
    try {
      params[patternPart.slice(1)] = decodeURIComponent(pathParts[index]);
    } catch {
      return null; // "%" mal formado: la ruta no coincide
    }
  }
  return params;
}

/** Lee un entero dentro de [min, max]; si no es válido devuelve undefined (se usa el valor por defecto). */
function integerInRange(value: unknown, min: number, max: number): number | undefined {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
}

/** Lee un número positivo y lo recorta a `max`; si no es válido devuelve undefined. */
function positiveNumberUpTo(value: unknown, max: number): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, max) : undefined;
}

const MOCK_DATA_RESPONSE = {
  orders: Object.values(ORDERS),
  shipments: Object.values(SHIPMENTS),
  prior_claims: PRIOR_CLAIMS,
  policy: POLICY,
  tools: TOOLS.map((tool) => ({ name: tool.name, description: tool.description, permission: tool.permission, schema: tool.schema })),
};
const PUBLIC_TEST_CASES = TEST_CASES.map(toPublicTestCase);
const CUSTOMER_LIST = Object.values(CUSTOMERS);

/** Manejador de todas las rutas /api/*. */
export function createApiHandler(options: ApiOptions): RequestHandler {
  const { createModel, store } = options;
  const readAuthConfig = () => options.auth ?? getAuthConfig();
  const hasServerKey = options.hasServerKey ?? (() => Boolean(process.env.ANTHROPIC_API_KEY));
  const isDeployed = options.isDeployed ?? Boolean(process.env.VERCEL);
  let serverModel: ClaudeModel | null = null;

  async function loadSessionOrFail(sessionId: string): Promise<Session> {
    const session = await store.load(sessionId);
    if (!session) throw new HttpError(404, 'sesión no encontrada');
    return session;
  }

  // ---------- Handlers ----------

  function handleGetConfig({ response, auth, configProblems }: RouteContext) {
    sendJson(response, 200, {
      model: CONFIG.MODEL,
      max_iterations: CONFIG.MAX_ITERATIONS,
      max_iterations_limit: CONFIG.MAX_ITERATIONS_LIMIT,
      token_budget: CONFIG.TOKEN_BUDGET,
      max_token_budget: CONFIG.MAX_TOKEN_BUDGET,
      repeat_threshold: CONFIG.REPEAT_THRESHOLD,
      today: CONFIG.TODAY,
      server_key_available: hasServerKey(),
      auth_required: Boolean(auth.accessCode) || isDeployed,
      token_ttl_minutes: auth.ttlMinutes,
      config_problems: configProblems,
    });
  }

  /** POST /api/auth/token  { access_code } → { access_token, token_type, expires_in, expires_at } */
  async function handleIssueToken({ request, response, auth }: RouteContext) {
    if (!auth.accessCode) {
      return sendJson(response, 400, { error: 'auth_disabled', detail: 'La autenticación no está activada en este servidor.' });
    }

    const attempts = await store.countAttempt(`token:${getClientIp(request)}`, TOKEN_ATTEMPT_WINDOW_SECONDS);
    if (attempts > MAX_TOKEN_ATTEMPTS) {
      return sendJson(
        response,
        429,
        { error: 'too_many_requests', detail: 'Demasiados intentos. Espera un minuto.' },
        { 'Retry-After': String(TOKEN_ATTEMPT_WINDOW_SECONDS) },
      );
    }

    const body = await readJsonBody(request);
    const accessCode = typeof body.access_code === 'string' ? body.access_code : '';
    if (!accessCode || !safeEqual(accessCode, auth.accessCode)) {
      return sendJson(response, 401, { error: 'invalid_access_code', detail: 'Código de acceso incorrecto.' });
    }
    sendJson(response, 200, issueToken(auth));
  }

  /** POST /api/sessions  { customer_id, max_iterations?, token_budget?, test_case_id? } */
  async function handleCreateSession({ request, response }: RouteContext) {
    const body = await readJsonBody(request);
    if (!isCustomerId(body.customer_id)) return sendJson(response, 400, { error: 'customer_id inválido' });

    const session = new Session(body.customer_id, {
      maxIterations: integerInRange(body.max_iterations, 1, CONFIG.MAX_ITERATIONS_LIMIT),
      tokenBudget: positiveNumberUpTo(body.token_budget, CONFIG.MAX_TOKEN_BUDGET),
    });
    if (typeof body.test_case_id === 'string' && TEST_CASES_BY_ID.has(body.test_case_id)) {
      session.testCaseId = body.test_case_id;
    }
    await store.save(session);
    sendJson(response, 201, { ...session.toState(), system_prompt: buildSystemPrompt(session), test_case_id: session.testCaseId });
  }

  async function handleGetSession({ response, params }: RouteContext) {
    const session = await loadSessionOrFail(params.sessionId);
    sendJson(response, 200, session.toState());
  }

  /** Historial crudo que recibe el modelo (para ver bloques tool_use / tool_result). */
  async function handleGetHistory({ response, params }: RouteContext) {
    const session = await loadSessionOrFail(params.sessionId);
    sendJson(response, 200, session.messages);
  }

  /**
   * POST /api/sessions/:sessionId/messages  { text }  → stream NDJSON de AgentEvent.
   * Header opcional X-Anthropic-Api-Key: la key del usuario, solo para esta petición. Nunca se guarda.
   */
  async function handlePostMessage({ request, response, params }: RouteContext) {
    const { sessionId } = params;
    const session = await loadSessionOrFail(sessionId);
    const body = await readJsonBody(request);
    const text = String(body.text ?? '').trim();
    if (!text) return sendJson(response, 400, { error: 'texto vacío' });

    const userApiKey = getHeader(request, 'x-anthropic-api-key')?.trim() || undefined;
    if (userApiKey && !API_KEY_PATTERN.test(userApiKey)) {
      return sendJson(response, 400, {
        error: 'invalid_api_key_format',
        detail: 'La API key debe empezar con sk-ant- y tener un formato válido.',
      });
    }
    if (!userApiKey && !hasServerKey()) {
      return sendJson(response, 400, { error: 'api_key_required', detail: 'Configura tu API key: el servidor no tiene una propia.' });
    }

    if (!(await store.tryLock(sessionId))) return sendJson(response, 409, { error: 'la sesión está procesando otro mensaje' });
    try {
      const emit: (event: AgentEvent) => void = startNdjsonStream(response);
      const isFirstMessage = session.messages.length === 0;
      try {
        const model = userApiKey ? createModel(userApiKey) : (serverModel ??= createModel());
        const turn = await processMessage(session, text, model, emit);
        // Si la sesión se abrió desde un caso de prueba, se evalúa el primer mensaje.
        const testCase = session.testCaseId ? TEST_CASES_BY_ID.get(session.testCaseId) : undefined;
        if (testCase && isFirstMessage) emit({ type: 'evaluation', evaluation: evaluateCase(testCase, session, turn) });
      } catch (error) {
        emit({ type: 'error', message: redactApiKeys((error as Error).message ?? String(error)) });
        emit({ type: 'state', state: session.toState() });
      }
      await store.save(session);
    } finally {
      await store.unlock(sessionId);
      response.end();
    }
  }

  const routes: Route[] = [
    { method: 'GET', path: '/api/config', isPublic: true, handle: handleGetConfig },
    { method: 'POST', path: '/api/auth/token', isPublic: true, handle: handleIssueToken },
    { method: 'GET', path: '/api/customers', handle: ({ response }) => sendJson(response, 200, CUSTOMER_LIST) },
    { method: 'GET', path: '/api/test-cases', handle: ({ response }) => sendJson(response, 200, PUBLIC_TEST_CASES) },
    { method: 'GET', path: '/api/mock-data', handle: ({ response }) => sendJson(response, 200, MOCK_DATA_RESPONSE) },
    { method: 'POST', path: '/api/sessions', handle: handleCreateSession },
    { method: 'GET', path: '/api/sessions/:sessionId', handle: handleGetSession },
    { method: 'GET', path: '/api/sessions/:sessionId/history', handle: handleGetHistory },
    { method: 'POST', path: '/api/sessions/:sessionId/messages', handle: handlePostMessage },
  ];

  function findRoute(method: string, path: string) {
    for (const route of routes) {
      if (route.method !== method) continue;
      const params = matchPath(route.path, path);
      if (params) return { route, params };
    }
    return null;
  }

  return async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://localhost');
      const path = resolveApiPath(url);
      const auth = readAuthConfig();
      const match = findRoute(request.method ?? 'GET', path);

      // Configuración incompleta: falla cerrado en todo salvo GET /api/config, que dice qué falta.
      const configProblems = findConfigProblems({ auth, storeKind: store.kind, isDeployed });
      if (configProblems.length > 0 && match?.route.handle !== handleGetConfig) {
        return sendJson(response, 500, { error: 'server_misconfigured', detail: configProblems.join(' ') });
      }

      // Todo lo que no es público exige Authorization: Bearer <token>, incluso las rutas que no existen.
      if (!match?.route.isPublic && auth.accessCode) {
        const rejected = rejectUnauthenticated(request, response, auth);
        if (rejected) return;
      }
      if (!match) return sendJson(response, 404, { error: 'ruta no encontrada' });

      await match.route.handle({ request, response, params: match.params, auth, configProblems });
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (!response.headersSent) sendJson(response, status, { error: redactApiKeys((error as Error).message) });
      else response.end();
    }
  };
}

/** Responde 401 si la petición no trae un token válido. Devuelve true si ya respondió. */
function rejectUnauthenticated(request: IncomingMessage, response: ServerResponse, auth: AuthConfig): boolean {
  const token = parseBearerHeader(getHeader(request, 'authorization'));
  const verification = token ? verifyToken(token, auth.secret) : 'invalid_token';
  if (verification === 'ok') return false;

  const isExpired = verification === 'expired_token';
  sendJson(
    response,
    401,
    { error: verification, detail: isExpired ? 'El token venció. Ingresa de nuevo el código de acceso.' : 'Falta un token válido.' },
    { 'WWW-Authenticate': `Bearer error="invalid_token"${isExpired ? ', error_description="expired"' : ''}` },
  );
  return true;
}
