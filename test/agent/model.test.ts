// Cliente real de la API: errores traducidos y origen de la key (sin llamar a la API).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import Anthropic from '@anthropic-ai/sdk';
import { createAnthropicModel, translateApiError } from '../../src/agent/model.js';

const headers = new Headers();

/** Cuerpo de error con la forma que devuelve la API real. */
const apiErrorBody = (type: string, message: string) => ({ type: 'error', error: { type, message } });

test('translateApiError da mensajes claros para errores de credenciales', () => {
  const unauthorized = new Anthropic.AuthenticationError(401, apiErrorBody('authentication_error', 'invalid x-api-key'), undefined, headers);
  assert.match(translateApiError(unauthorized).message, /inválida, vencida o deshabilitada/);

  const forbidden = new Anthropic.PermissionDeniedError(403, apiErrorBody('permission_error', 'forbidden'), undefined, headers);
  assert.match(translateApiError(forbidden).message, /no permite usar la API/);

  const organizationKey = new Anthropic.BadRequestError(400, apiErrorBody('invalid_request_error', 'missing anthropic-workspace-id header'), undefined, headers);
  assert.match(translateApiError(organizationKey).message, /limitada a un solo workspace/);
});

test('translateApiError explica los fallos de red, de límite, de saldo y la cancelación', () => {
  const cases: [unknown, RegExp][] = [
    [new Anthropic.APIUserAbortError(), /Turno cancelado/],
    [new Anthropic.APIConnectionTimeoutError(), /tardó demasiado/],
    [new Anthropic.APIConnectionError({ message: 'Connection error.' }), /No se pudo conectar con api\.anthropic\.com/],
    [new Anthropic.RateLimitError(429, apiErrorBody('rate_limit_error', 'rate limited'), undefined, headers), /límite de uso/],
    [new Anthropic.OverloadedError(529, apiErrorBody('overloaded_error', 'Overloaded'), undefined, headers), /saturada/],
    [new Anthropic.InternalServerError(500, apiErrorBody('api_error', 'boom'), undefined, headers), /falló por dentro/],
    [new Anthropic.PaymentRequiredError(402, apiErrorBody('billing_error', 'pay'), undefined, headers), /saldo/],
    [new Anthropic.BadRequestError(400, apiErrorBody('invalid_request_error', 'Your credit balance is too low to access the API'), undefined, headers), /saldo/],
  ];
  for (const [error, expected] of cases) assert.match(translateApiError(error).message, expected);
});

test('translateApiError deja pasar los demás errores tal cual', () => {
  const otherBadRequest = new Anthropic.BadRequestError(400, apiErrorBody('invalid_request_error', 'max_tokens too large'), undefined, headers);
  assert.equal(translateApiError(otherBadRequest), otherBadRequest);

  const plain = new Error('red caída');
  assert.equal(translateApiError(plain), plain);
  assert.equal(translateApiError('texto').message, 'texto');
});

test('los mensajes traducidos nunca repiten la key', () => {
  const error = new Anthropic.AuthenticationError(401, apiErrorBody('authentication_error', 'invalid key sk-ant-api03-secreta'), undefined, headers);
  assert.ok(!translateApiError(error).message.includes('sk-ant'));
});

test('createAnthropicModel sin key de servidor ni de usuario falla con un mensaje claro', (context) => {
  const original = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  context.after(() => {
    if (original !== undefined) process.env.ANTHROPIC_API_KEY = original;
  });
  assert.throws(() => createAnthropicModel(), /Falta ANTHROPIC_API_KEY/);
});

test('createAnthropicModel informa de dónde sale la key, nunca la key misma', (context) => {
  const original = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'sk-ant-del-servidor-para-pruebas';
  context.after(() => {
    if (original === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = original;
  });

  const serverModel = createAnthropicModel();
  const userModel = createAnthropicModel('sk-ant-api03-del-usuario-1234567');
  assert.equal(serverModel.keySource, 'server');
  assert.equal(userModel.keySource, 'user');
  assert.ok(!JSON.stringify(userModel).includes('sk-ant'));
});
