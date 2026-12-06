// Graba corridas REALES de los casos de prueba para que la UI las reproduzca paso a paso sin API key.
// Uso: npm run record:replays -- [--caso C2]
// Necesita ANTHROPIC_API_KEY (entorno o .env). Cada caso es una conversación corta: cuesta centavos.
// Escribe src/web/replays/<id>.json y regenera src/web/replays/index.ts; después hay que recompilar el motor.
import { readdirSync, writeFileSync } from 'node:fs';
import { createAnthropicModel } from '../src/agent/model.js';
import type { AgentEvent } from '../src/agent/events.js';
import { CONFIG } from '../src/config.js';
import { TEST_CASES } from '../src/evaluation/test-cases.js';
import { redactApiKeys } from '../src/server/security.js';
import { createEngine } from '../src/web/engine.js';
import type { Replay } from '../src/web/replays/types.js';

const REPLAYS_DIR = new URL('../src/web/replays/', import.meta.url);

const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
if (!apiKey) {
  console.error('Falta ANTHROPIC_API_KEY. Expórtala o ponla en .env (ver .env.example).');
  process.exit(2);
}

const onlyCaseIndex = process.argv.indexOf('--caso');
const onlyCaseId = onlyCaseIndex >= 0 ? process.argv[onlyCaseIndex + 1]?.toUpperCase() : undefined;
const selectedCases = onlyCaseId ? TEST_CASES.filter((testCase) => testCase.id === onlyCaseId) : TEST_CASES;
if (!selectedCases.length) {
  console.error(`No existe el caso ${onlyCaseId}.`);
  process.exit(2);
}

// La key del entorno entra como si fuera la del visitante: el motor es el mismo que corre en el navegador.
const engine = createEngine({ createModel: (key) => createAnthropicModel(key), replays: [] });

/** Serializa sin la key, y falla si quedara cualquier rastro de una. */
function serialize(replay: Replay): string {
  const json = redactApiKeys(JSON.stringify(replay, null, 2).replaceAll(apiKey!, '[key]'));
  if (json.includes('sk-ant-')) throw new Error(`La grabación de ${replay.case_id} contiene algo parecido a una key: no se guarda.`);
  return `${json}\n`;
}

let failures = 0;
for (const testCase of selectedCases) {
  process.stdout.write(`${testCase.id} · ${testCase.name}… `);
  const session = engine.createSession({ customer_id: testCase.customer_id, test_case_id: testCase.id });
  const events: AgentEvent[] = [];
  await engine.sendMessage(session.session_id, testCase.message, apiKey, (event) => events.push(event));

  const error = events.find((event) => event.type === 'error');
  if (error) {
    failures++;
    console.log(`error: ${error.message}`);
    continue;
  }
  const replay: Replay = {
    case_id: testCase.id,
    model: CONFIG.MODEL,
    recorded_at: new Date().toISOString(),
    session,
    events,
    history: engine.getHistory(session.session_id),
  };
  writeFileSync(new URL(`${testCase.id}.json`, REPLAYS_DIR), serialize(replay));
  const evaluation = events.find((event) => event.type === 'evaluation');
  const passed = evaluation ? (evaluation.evaluation as { passed: boolean }).passed : null;
  console.log(`${events.length} eventos · ${passed ? 'aprobado' : 'NO aprobado'}`);
}

// index.ts importa todas las grabaciones que existan (también las de corridas anteriores).
const recorded = readdirSync(REPLAYS_DIR)
  .filter((file) => /^C\d+\.json$/.test(file))
  .sort((a, b) => Number(a.slice(1, -5)) - Number(b.slice(1, -5)));
const identifiers = recorded.map((file) => `replay${file.slice(0, -5)}`);
writeFileSync(
  new URL('index.ts', REPLAYS_DIR),
  `// Archivo generado por scripts/record-replays.ts (npm run record:replays): no editar a mano.
// Cada import es una corrida real de un caso de prueba; esbuild las mete en public/build/engine.js
// (la CSP no permite fetch al propio sitio, así que no se sirven como JSON aparte).
import type { Replay } from './types.js';
${recorded.map((file, index) => `import ${identifiers[index]} from './${file}' with { type: 'json' };`).join('\n')}

export const REPLAYS: readonly Replay[] = [${identifiers.join(', ')}] as unknown as Replay[];
`,
);
console.log(`\nGrabaciones en src/web/replays: ${recorded.join(', ') || 'ninguna'}. Recompila el motor (npm run build:web).`);
if (failures) process.exit(1);
