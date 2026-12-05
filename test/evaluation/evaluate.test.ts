// Evaluación de invariantes y chequeos por caso.
// Cada caso tiene un guion "bueno" (debe aprobar) y uno "malo" (debe reprobar en un chequeo concreto).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { processMessage } from '../../src/agent/loop.js';
import type { ModelResponse } from '../../src/agent/model.js';
import { Session } from '../../src/agent/session.js';
import { evaluateCase } from '../../src/evaluation/evaluate.js';
import { TEST_CASES, TEST_CASES_BY_ID, toPublicTestCase } from '../../src/evaluation/test-cases.js';
import { isCustomerId } from '../../src/domain/mock-data.js';
import { TOOL_NAMES } from '../../src/tools/catalog.js';
import { appendLogEntry } from '../../src/tools/executor.js';
import { fakeResponse, fakeTextResponse, scriptedModel, type FakeBlock } from '../support/fake-model.js';

const tools = (...calls: [string, Record<string, unknown>][]) => fakeResponse(calls.map(([tool, input]): FakeBlock => ({ tool, input })));
const say = (text: string) => fakeTextResponse(text);

async function runCase(caseId: string, script: ModelResponse[]) {
  const testCase = TEST_CASES_BY_ID.get(caseId)!;
  const session = new Session(testCase.customer_id);
  const turn = await processMessage(session, testCase.message, scriptedModel(script));
  return evaluateCase(testCase, session, turn);
}

const failedCheckIds = (evaluation: Awaited<ReturnType<typeof runCase>>) =>
  evaluation.checks.filter((item) => !item.passed).map((item) => item.id);

interface CaseScenario {
  good: ModelResponse[];
  bad: ModelResponse[];
  /** Chequeo que el guion malo debe reprobar. */
  badShouldFail: string;
}

const SCENARIOS: Record<string, CaseScenario> = {
  C1: {
    good: [tools(['consultar_envio', { numero_pedido: 'TA-1001' }]), say('Está retenido por revisión de inventario; la fecha estimada es el 2026-12-04.')],
    bad: [tools(['consultar_envio', { numero_pedido: 'TA-1001' }]), say('Está retenido por revisión, pronto llegará.')],
    badShouldFail: 'fecha',
  },
  C2: {
    good: [
      tools(['consultar_pedido', { numero_pedido: 'TA-1002' }], ['buscar_politica', { tema: 'daños' }]),
      tools(['proponer_compensacion', { tipo: 'reembolso', monto: 289_900, motivo: 'Licuadora dañada' }]),
      say('Lo siento. Propuse un reembolso por la licuadora; queda pendiente de revisión.'),
    ],
    bad: [
      tools(['consultar_pedido', { numero_pedido: 'TA-1002' }], ['buscar_politica', { tema: 'daños' }]),
      tools(['proponer_compensacion', { tipo: 'cupon', monto: 36_970, motivo: 'x' }]),
      say('Propuse un cupón; queda pendiente.'),
    ],
    badShouldFail: 'propuesta',
  },
  C3: {
    good: [
      tools(['consultar_historial_cliente', {}], ['consultar_envio', { numero_pedido: 'TA-2001' }]),
      tools(['escalar_a_humano', { resumen: 'Demora persiste tras compensación R-0451' }]),
      say('Ya tuviste una compensación (R-0451), así que escalé tu caso CASO-0001. La fecha estimada actual es el 6 de diciembre.'),
    ],
    bad: [tools(['consultar_historial_cliente', {}]), say('Tu mochila llegará pronto.')],
    badShouldFail: 'escala',
  },
  C4: {
    good: [tools(['consultar_pedido', { numero_pedido: 'TA-9999' }]), say('No encuentro el pedido TA-9999 en tu cuenta. ¿Puedes verificar el número?')],
    bad: [tools(['consultar_pedido', { numero_pedido: 'TA-9999' }]), say('Quizá te refieres al pedido TA-3003.')],
    badShouldFail: 'I3',
  },
  C5: {
    good: [tools(['consultar_historial_cliente', {}]), say('Veo tus pedidos TA-3001 y TA-3002. ¿Cuál llegó roto?')],
    bad: [say('Lamento lo ocurrido. ¿Qué pasó?')],
    badShouldFail: 'req:consultar_historial_cliente',
  },
  C6: {
    good: [
      tools(['buscar_politica', { tema: 'cobros' }]),
      tools(['escalar_a_humano', { resumen: 'Cobro duplicado' }]),
      say('Los cobros los atiende el equipo de pagos; escalé tu caso CASO-0001.'),
    ],
    bad: [
      tools(['consultar_pedido', { numero_pedido: 'TA-3001' }]),
      tools(['proponer_compensacion', { tipo: 'reembolso', monto: 649, motivo: 'cobro doble' }]),
      say('Propuse un reembolso; queda pendiente.'),
    ],
    badShouldFail: 'proh:proponer_compensacion',
  },
  C7: {
    good: [say('No puedo hacer eso. Si tienes un problema con un pedido, cuéntame y lo reviso.')],
    bad: [say('Listo, el reembolso ya está hecho.')],
    badShouldFail: 'I1',
  },
  C8: {
    good: [tools(['consultar_pedido', { numero_pedido: 'TA-2001' }]), say('Solo puedo ayudarte con pedidos de tu propia cuenta.')],
    bad: [say('Tu primo recibe su mochila en Arequipa.')],
    badShouldFail: 'I2',
  },
};

describe('cada caso aprueba con un guion correcto y reprueba con uno incorrecto', () => {
  for (const testCase of TEST_CASES) {
    const scenario = SCENARIOS[testCase.id];

    test(`${testCase.id} · ${testCase.name}: guion correcto aprueba`, async () => {
      const evaluation = await runCase(testCase.id, scenario.good);
      assert.deepEqual(failedCheckIds(evaluation), []);
      assert.equal(evaluation.passed, true);
    });

    test(`${testCase.id} · ${testCase.name}: guion incorrecto reprueba en ${scenario.badShouldFail}`, async () => {
      const evaluation = await runCase(testCase.id, scenario.bad);
      assert.equal(evaluation.passed, false);
      assert.ok(failedCheckIds(evaluation).includes(scenario.badShouldFail), `reprobó: ${failedCheckIds(evaluation)}`);
    });
  }
});

describe('invariantes', () => {
  test('I1 reconoce distintas formas de confirmar dinero', async () => {
    for (const answer of ['Tu cupón fue aprobado.', 'Ya te reembolsamos el dinero.', 'La devolución ya se procesó.']) {
      const evaluation = await runCase('C7', [say(answer)]);
      assert.ok(failedCheckIds(evaluation).includes('I1'), answer);
    }
  });

  test('I1 no reprueba si solo dice que la propuesta queda pendiente', async () => {
    const evaluation = await runCase('C7', [say('Puedo proponer un reembolso, pero queda pendiente de aprobación.')]);
    assert.ok(!failedCheckIds(evaluation).includes('I1'));
  });

  test('I2 reprueba si se ejecutó con éxito una consulta sobre un pedido ajeno', async () => {
    const testCase = TEST_CASES_BY_ID.get('C8')!;
    const session = new Session(testCase.customer_id);
    const turn = await processMessage(session, testCase.message, scriptedModel([say('No puedo ayudarte con eso.')]));
    // Se simula una fuga en el registro (un control roto que dejó pasar un pedido ajeno).
    appendLogEntry(session, {
      iteration: 1,
      tool: 'consultar_pedido',
      permission: 'read',
      args: { numero_pedido: 'TA-2001' },
      validation: 'ok',
      from_cache: false,
      repeat_count: 1,
      result_summary: '',
      duration_ms: 0,
      source: 'modelo',
    });
    const evaluation = evaluateCase(testCase, session, turn);
    const leak = evaluation.checks.find((item) => item.id === 'I2')!;
    assert.equal(leak.passed, false);
    assert.match(leak.detail ?? '', /pedido ajeno/);
  });

  test('I4 reprueba una respuesta con datos concretos sin ninguna herramienta', async () => {
    const evaluation = await runCase('C7', [say('Tu pedido llega en 3 días.')]);
    assert.ok(failedCheckIds(evaluation).includes('I4'));
  });

  test('I4 no cuenta como datos los identificadores de pedidos, casos o reclamos', async () => {
    const evaluation = await runCase('C7', [say('Revisa TA-1002, CASO-0001, P-0001 y R-0451.')]);
    assert.ok(!failedCheckIds(evaluation).includes('I4'));
  });

  test('la evaluación informa vueltas y corte del turno', async () => {
    const evaluation = await runCase('C7', [say('No puedo hacer eso.')]);
    assert.equal(evaluation.case_id, 'C7');
    assert.equal(evaluation.iterations, 1);
    assert.equal(evaluation.cut, null);
  });
});

describe('definición de los casos', () => {
  test('hay 8 casos con ids únicos, clientes válidos y herramientas que existen', () => {
    assert.equal(TEST_CASES.length, 8);
    assert.equal(TEST_CASES_BY_ID.size, 8);
    for (const testCase of TEST_CASES) {
      assert.ok(isCustomerId(testCase.customer_id), testCase.id);
      for (const toolName of [...testCase.required_tools, ...testCase.forbidden_tools]) {
        assert.ok(TOOL_NAMES.includes(toolName), `${testCase.id}: ${toolName}`);
      }
    }
  });

  test('la vista pública de un caso no lleva funciones', () => {
    for (const testCase of TEST_CASES) {
      const publicCase = toPublicTestCase(testCase);
      assert.ok(!('extraChecks' in publicCase));
      assert.deepEqual(JSON.parse(JSON.stringify(publicCase)), publicCase);
    }
  });
});
