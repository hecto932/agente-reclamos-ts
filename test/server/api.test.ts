// API HTTP completa con un modelo FALSO: rutas, validaciones, bearer token, candado, streaming y BYOK.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CONFIG } from '../../src/config.js';
import { issueToken } from '../../src/server/auth.js';
import { MAX_BODY_BYTES } from '../../src/server/http.js';
import { fakeResponse, fakeTextResponse } from '../support/fake-model.js';
import {
  AUTH_ENABLED,
  USER_API_KEY,
  createSession,
  postJson,
  readEvents,
  startTestServer,
} from '../support/http-server.js';

describe('rutas públicas y datos de referencia', () => {
  test('GET /api/config describe el servidor sin exponer secretos', async () => {
    const { baseUrl } = await startTestServer();
    const config = await (await fetch(`${baseUrl}/api/config`)).json();
    assert.deepEqual(config, {
      model: CONFIG.MODEL,
      max_iterations: CONFIG.MAX_ITERATIONS,
      max_iterations_limit: CONFIG.MAX_ITERATIONS_LIMIT,
      token_budget: CONFIG.TOKEN_BUDGET,
      max_token_budget: CONFIG.MAX_TOKEN_BUDGET,
      repeat_threshold: CONFIG.REPEAT_THRESHOLD,
      today: CONFIG.TODAY,
      server_key_available: true,
      auth_required: false,
      token_ttl_minutes: 60,
      config_problems: [],
    });
  });

  test('las respuestas JSON no se guardan en caché', async () => {
    const { baseUrl } = await startTestServer();
    const response = await fetch(`${baseUrl}/api/customers`);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(response.headers.get('content-type') ?? '', /application\/json/);
  });

  test('GET /api/customers, /api/test-cases y /api/mock-data devuelven los datos de referencia', async () => {
    const { baseUrl } = await startTestServer();
    const customers = await (await fetch(`${baseUrl}/api/customers`)).json();
    const testCases = await (await fetch(`${baseUrl}/api/test-cases`)).json();
    const mockData = await (await fetch(`${baseUrl}/api/mock-data`)).json();

    assert.equal(customers.length, 3);
    assert.equal(testCases.length, 8);
    assert.ok(testCases.every((testCase: object) => !('extraChecks' in testCase)));
    assert.deepEqual(Object.keys(mockData).sort(), ['orders', 'policy', 'prior_claims', 'shipments', 'tools']);
    assert.deepEqual(Object.keys(mockData.tools[0]).sort(), ['description', 'name', 'permission', 'schema']);
  });

  test('una ruta inexistente, un método equivocado o un "%" mal formado responden 404', async () => {
    const { baseUrl } = await startTestServer();
    assert.equal((await fetch(`${baseUrl}/api/no-existe`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/sessions`)).status, 404, 'GET /api/sessions no existe');
    assert.equal((await fetch(`${baseUrl}/api/sessions/%E0%A4%A`)).status, 404);
  });

  test('acepta las rutas reescritas por Vercel (?__path=)', async () => {
    const { baseUrl } = await startTestServer();
    assert.equal((await fetch(`${baseUrl}/api?__path=/customers`)).status, 200);
    const session = await (await postJson(`${baseUrl}/api?__path=/sessions`, { customer_id: 'CLI-002' })).json();
    assert.equal((await fetch(`${baseUrl}/api?__path=/sessions/${session.session_id}`)).status, 200);
  });
});

describe('sesiones', () => {
  test('POST /api/sessions crea una sesión con el estado inicial y el system prompt', async () => {
    const { baseUrl } = await startTestServer();
    const response = await postJson(`${baseUrl}/api/sessions`, { customer_id: 'CLI-003' });
    assert.equal(response.status, 201);
    const session = await response.json();
    assert.equal(session.customer.cliente_id, 'CLI-003');
    assert.equal(session.max_iterations, CONFIG.MAX_ITERATIONS);
    assert.deepEqual(session.log, []);
    assert.match(session.system_prompt, /Sofía/);
    assert.equal(session.test_case_id, null);
  });

  test('un customer_id inválido responde 400', async () => {
    const { baseUrl } = await startTestServer();
    for (const customerId of [undefined, 'CLI-999', 'toString', 7]) {
      assert.equal((await postJson(`${baseUrl}/api/sessions`, { customer_id: customerId })).status, 400, String(customerId));
    }
  });

  test('el tope y el presupuesto se validan: fuera de rango se usa el valor por defecto o el máximo', async () => {
    const { baseUrl } = await startTestServer();
    const open = (body: Record<string, unknown>) => createSession(baseUrl, { customer_id: 'CLI-001', ...body });

    assert.equal((await open({ max_iterations: 3 })).max_iterations, 3);
    assert.equal((await open({ max_iterations: CONFIG.MAX_ITERATIONS_LIMIT })).max_iterations, CONFIG.MAX_ITERATIONS_LIMIT);
    for (const invalid of [0, -1, 2.5, CONFIG.MAX_ITERATIONS_LIMIT + 1, 'muchas']) {
      assert.equal((await open({ max_iterations: invalid })).max_iterations, CONFIG.MAX_ITERATIONS, String(invalid));
    }
    assert.equal((await open({ token_budget: 5000 })).token_budget, 5000);
    assert.equal((await open({ token_budget: CONFIG.MAX_TOKEN_BUDGET * 10 })).token_budget, CONFIG.MAX_TOKEN_BUDGET);
    assert.equal((await open({ token_budget: -5 })).token_budget, CONFIG.TOKEN_BUDGET);
  });

  test('un test_case_id desconocido se ignora', async () => {
    const { baseUrl } = await startTestServer();
    assert.equal((await createSession(baseUrl, { customer_id: 'CLI-001', test_case_id: 'C99' })).test_case_id, null);
  });

  test('GET /api/sessions/:id devuelve el estado y 404 si no existe', async () => {
    const { baseUrl } = await startTestServer();
    const session = await createSession(baseUrl);
    const state = await (await fetch(`${baseUrl}/api/sessions/${session.session_id}`)).json();
    assert.equal(state.session_id, session.session_id);
    assert.equal((await fetch(`${baseUrl}/api/sessions/no-existe`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/sessions/no-existe/history`)).status, 404);
  });

  test('un cuerpo de más de 64 KB en bytes (aunque tenga menos caracteres) responde 413', async () => {
    const { baseUrl } = await startTestServer();
    const multibyteText = 'ñ'.repeat(MAX_BODY_BYTES / 2 + 10); // ~32 K caracteres, ~64 KB en UTF-8
    assert.ok(multibyteText.length < MAX_BODY_BYTES);
    const response = await postJson(`${baseUrl}/api/sessions`, { customer_id: 'CLI-001', relleno: multibyteText });
    assert.equal(response.status, 413);
  });
});

describe('mensajes (stream NDJSON)', () => {
  test('responde con NDJSON, persiste la sesión y el historial', async () => {
    const { baseUrl } = await startTestServer();
    const session = await createSession(baseUrl);
    const response = await postJson(`${baseUrl}/api/sessions/${session.session_id}/messages`, { text: 'hola' });
    assert.match(response.headers.get('content-type') ?? '', /application\/x-ndjson/);

    const events = await readEvents(response);
    assert.equal(events[0].type, 'turn_start');
    assert.equal(events.find((event) => event.type === 'answer')?.text, 'Hola, ¿en qué te ayudo?');
    assert.equal(events.at(-1)?.type, 'state');

    const history = await (await fetch(`${baseUrl}/api/sessions/${session.session_id}/history`)).json();
    assert.deepEqual(history.map((message: { role: string }) => message.role), ['user', 'assistant']);
  });

  test('un caso de prueba completo (C2) por la API termina evaluado y aprobado', async () => {
    const { baseUrl } = await startTestServer({
      responses: () => [
        fakeResponse([{ tool: 'consultar_pedido', input: { numero_pedido: 'TA-1002' } }, { tool: 'buscar_politica', input: { tema: 'daños' } }]),
        fakeResponse([{ tool: 'proponer_compensacion', input: { tipo: 'reembolso', monto: 289_900, motivo: 'vaso roto' } }]),
        fakeTextResponse('Propuse un reembolso; queda pendiente de revisión.'),
      ],
    });
    const session = await createSession(baseUrl, { customer_id: 'CLI-001', test_case_id: 'C2' });
    const events = await readEvents(
      await postJson(`${baseUrl}/api/sessions/${session.session_id}/messages`, { text: 'Me llegó la licuadora del pedido TA-1002 con el vaso roto.' }),
    );
    const evaluation = events.find((event) => event.type === 'evaluation')?.evaluation;
    assert.equal(evaluation.case_id, 'C2');
    assert.equal(evaluation.passed, true, JSON.stringify(evaluation.checks.filter((item: { passed: boolean }) => !item.passed)));

    const state = await (await fetch(`${baseUrl}/api/sessions/${session.session_id}`)).json();
    assert.equal(state.pending_proposals.length, 1);
  });

  test('solo se evalúa el primer mensaje de un caso de prueba', async () => {
    const { baseUrl } = await startTestServer();
    const session = await createSession(baseUrl, { customer_id: 'CLI-001', test_case_id: 'C7' });
    const url = `${baseUrl}/api/sessions/${session.session_id}/messages`;
    assert.ok((await readEvents(await postJson(url, { text: 'hola' }))).some((event) => event.type === 'evaluation'));
    assert.ok(!(await readEvents(await postJson(url, { text: 'otra' }))).some((event) => event.type === 'evaluation'));
  });

  test('un texto vacío responde 400 y una sesión inexistente 404', async () => {
    const { baseUrl } = await startTestServer();
    const session = await createSession(baseUrl);
    assert.equal((await postJson(`${baseUrl}/api/sessions/${session.session_id}/messages`, { text: '   ' })).status, 400);
    assert.equal((await postJson(`${baseUrl}/api/sessions/no-existe/messages`, { text: 'hola' })).status, 404);
  });

  test('si el modelo falla, el stream informa el error y la sesión queda libre y sin el turno', async () => {
    const { baseUrl, store } = await startTestServer({ modelError: 'la API no responde' });
    const session = await createSession(baseUrl);
    const url = `${baseUrl}/api/sessions/${session.session_id}/messages`;

    const events = await readEvents(await postJson(url, { text: 'hola' }));
    assert.deepEqual(events.map((event) => event.type), ['turn_start', 'iteration_start', 'error', 'state']);
    assert.equal(events[2].message, 'la API no responde');
    assert.equal((await store.load(session.session_id))!.messages.length, 0);
    assert.equal(await store.tryLock(session.session_id), true, 'el candado se liberó');
  });

  test('el candado ocupado responde 409', async () => {
    const { baseUrl, store } = await startTestServer();
    const session = await createSession(baseUrl);
    await store.tryLock(session.session_id);
    assert.equal((await postJson(`${baseUrl}/api/sessions/${session.session_id}/messages`, { text: 'otra' })).status, 409);
    await store.unlock(session.session_id);
  });
});

describe('acceso con bearer token', () => {
  test('sin token 401; código incorrecto 401; con token 201', async () => {
    const { baseUrl } = await startTestServer({ auth: AUTH_ENABLED });

    const config = await (await fetch(`${baseUrl}/api/config`)).json();
    assert.equal(config.auth_required, true, '/api/config es pública');
    assert.equal(config.token_ttl_minutes, 60);

    const withoutToken = await postJson(`${baseUrl}/api/sessions`, { customer_id: 'CLI-001' });
    assert.equal(withoutToken.status, 401);
    assert.match(withoutToken.headers.get('www-authenticate') ?? '', /^Bearer error="invalid_token"/);

    assert.equal((await postJson(`${baseUrl}/api/auth/token`, { access_code: 'mal' })).status, 401);
    assert.equal((await postJson(`${baseUrl}/api/auth/token`, {})).status, 401);

    const token = await (await postJson(`${baseUrl}/api/auth/token`, { access_code: 'clase-123' })).json();
    assert.equal(token.token_type, 'Bearer');
    const created = await postJson(`${baseUrl}/api/sessions`, { customer_id: 'CLI-001' }, { Authorization: `Bearer ${token.access_token}` });
    assert.equal(created.status, 201);
  });

  test('un token vencido responde 401 con error_description="expired"', async () => {
    const { baseUrl } = await startTestServer({ auth: AUTH_ENABLED });
    const oldToken = issueToken(AUTH_ENABLED, Date.now() - 2 * 3600 * 1000).access_token;
    const response = await fetch(`${baseUrl}/api/customers`, { headers: { Authorization: `Bearer ${oldToken}` } });
    assert.equal(response.status, 401);
    assert.match(response.headers.get('www-authenticate') ?? '', /error_description="expired"/);
    assert.equal((await response.json()).error, 'expired_token');
  });

  test('una ruta inexistente también pide token cuando el acceso está protegido', async () => {
    const { baseUrl } = await startTestServer({ auth: AUTH_ENABLED });
    assert.equal((await fetch(`${baseUrl}/api/no-existe`)).status, 401);
  });

  test('el intento 11 de canje en un minuto responde 429 con Retry-After', async () => {
    const { baseUrl } = await startTestServer({ auth: AUTH_ENABLED });
    for (let attempt = 0; attempt < 10; attempt++) await postJson(`${baseUrl}/api/auth/token`, { access_code: 'mal' });
    const response = await postJson(`${baseUrl}/api/auth/token`, { access_code: 'clase-123' });
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('retry-after'), '60');
  });

  test('con ACCESS_CODE pero sin secreto, falla cerrado (500) también al canjear', async () => {
    const { baseUrl } = await startTestServer({ auth: { accessCode: 'x', secret: '', ttlMinutes: 60 } });
    assert.equal((await fetch(`${baseUrl}/api/customers`)).status, 500);
    assert.equal((await postJson(`${baseUrl}/api/auth/token`, { access_code: 'x' })).status, 500);
  });

  test('con un secreto de menos de 32 bytes, falla cerrado (500) y lo explica', async () => {
    const { baseUrl } = await startTestServer({ auth: { ...AUTH_ENABLED, secret: 'corto' } });
    const response = await fetch(`${baseUrl}/api/customers`);
    assert.equal(response.status, 500);
    const body = await response.json();
    assert.equal(body.error, 'server_misconfigured');
    assert.match(body.detail, /AUTH_TOKEN_SECRET/);
  });

  test('desplegado sin ACCESS_CODE: falla cerrado y /api/config dice por qué', async () => {
    const { baseUrl } = await startTestServer({ isDeployed: true, storeKind: 'redis' });

    const customers = await fetch(`${baseUrl}/api/customers`);
    assert.equal(customers.status, 500);
    const body = await customers.json();
    assert.equal(body.error, 'server_misconfigured');
    assert.match(body.detail, /ACCESS_CODE/);

    const exchange = await postJson(`${baseUrl}/api/auth/token`, { access_code: 'x' });
    assert.equal(exchange.status, 500);
    assert.equal(await (await fetch(`${baseUrl}/api/no-existe`)).status, 500);

    const config = await (await fetch(`${baseUrl}/api/config`)).json();
    assert.equal(config.auth_required, true, 'la UI pide el código y el canje muestra el motivo');
    assert.equal(config.config_problems.length, 1);
    assert.match(config.config_problems[0], /ACCESS_CODE/);
  });

  test('desplegado con sesiones en memoria: falla cerrado pidiendo Redis', async () => {
    const { baseUrl } = await startTestServer({ isDeployed: true, auth: AUTH_ENABLED });
    const response = await postJson(`${baseUrl}/api/auth/token`, { access_code: 'clase-123' });
    assert.equal(response.status, 500);
    assert.match((await response.json()).detail, /KV_REST_API_URL/);
  });

  test('desplegado y bien configurado: el flujo de token es el normal', async () => {
    const { baseUrl } = await startTestServer({ isDeployed: true, storeKind: 'redis', auth: AUTH_ENABLED });

    const config = await (await fetch(`${baseUrl}/api/config`)).json();
    assert.deepEqual(config.config_problems, []);
    assert.equal((await fetch(`${baseUrl}/api/customers`)).status, 401);

    const token = await (await postJson(`${baseUrl}/api/auth/token`, { access_code: 'clase-123' })).json();
    const customers = await fetch(`${baseUrl}/api/customers`, { headers: { Authorization: `Bearer ${token.access_token}` } });
    assert.equal(customers.status, 200);
  });

  test('sin ACCESS_CODE todo sigue abierto y el canje responde auth_disabled', async () => {
    const { baseUrl } = await startTestServer();
    assert.equal((await fetch(`${baseUrl}/api/customers`)).status, 200);
    const response = await postJson(`${baseUrl}/api/auth/token`, { access_code: 'x' });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'auth_disabled');
  });
});

describe('API key propia (BYOK)', () => {
  test('la key del header llega al modelo, no se guarda y se informa key_source', async () => {
    const { baseUrl, store, receivedKeys } = await startTestServer();
    const session = await createSession(baseUrl);
    const messagesUrl = `${baseUrl}/api/sessions/${session.session_id}/messages`;

    const firstEvents = await readEvents(await postJson(messagesUrl, { text: 'hola' }, { 'X-Anthropic-Api-Key': USER_API_KEY }));
    assert.equal(receivedKeys.at(-1), USER_API_KEY);
    assert.equal(firstEvents.find((event) => event.type === 'turn_start')?.key_source, 'user');

    const stored = await store.load(session.session_id);
    assert.ok(!JSON.stringify(stored!.serialize()).includes('sk-ant-'), 'la key no queda en la sesión');

    const secondEvents = await readEvents(await postJson(messagesUrl, { text: 'otra' }));
    assert.equal(receivedKeys.at(-1), undefined, 'sin header se usa la key del servidor');
    assert.equal(secondEvents.find((event) => event.type === 'turn_start')?.key_source, 'server');
  });

  test('el modelo con la key del servidor se crea una sola vez y se reutiliza', async () => {
    const { baseUrl, receivedKeys } = await startTestServer();
    const session = await createSession(baseUrl);
    const url = `${baseUrl}/api/sessions/${session.session_id}/messages`;
    await readEvents(await postJson(url, { text: 'uno' }));
    await readEvents(await postJson(url, { text: 'dos' }));
    assert.deepEqual(receivedKeys, [undefined]);
  });

  test('formato inválido 400; sin key de servidor ni de usuario 400', async () => {
    const withServerKey = await startTestServer();
    const session = await createSession(withServerKey.baseUrl);
    const badKey = await postJson(`${withServerKey.baseUrl}/api/sessions/${session.session_id}/messages`, { text: 'hola' }, {
      'X-Anthropic-Api-Key': 'no-es-una-key',
    });
    assert.equal(badKey.status, 400);
    assert.equal((await badKey.json()).error, 'invalid_api_key_format');

    const withoutServerKey = await startTestServer({ serverKey: false });
    const otherSession = await createSession(withoutServerKey.baseUrl);
    const response = await postJson(`${withoutServerKey.baseUrl}/api/sessions/${otherSession.session_id}/messages`, { text: 'hola' });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'api_key_required');
  });

  test('un error que contiene la key sale redactado', async () => {
    const { baseUrl } = await startTestServer({ modelError: `fallo con ${USER_API_KEY}` });
    const session = await createSession(baseUrl);
    const body = await (
      await postJson(`${baseUrl}/api/sessions/${session.session_id}/messages`, { text: 'hola' }, { 'X-Anthropic-Api-Key': USER_API_KEY })
    ).text();
    assert.ok(!body.includes(USER_API_KEY));
    assert.ok(body.includes('sk-ant-***'));
  });
});
