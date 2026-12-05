// Runner de los 8 casos de prueba.
// Uso: npm run casos -- [--caso C2] [--corridas 3] [--silencioso]
import { mkdirSync, writeFileSync } from 'node:fs';
import { processMessage } from '../agent/loop.js';
import { Session } from '../agent/session.js';
import { CONFIG } from '../config.js';
import { evaluateCase, type Evaluation } from '../evaluation/evaluate.js';
import { TEST_CASES } from '../evaluation/test-cases.js';
import { colors, createModelOrExit, printEvent, sanitizeForTerminal } from './terminal.js';

type RunResult = Evaluation & { run: number; answer: string };

const REPORTS_DIR = 'reportes';

function readFlag(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const onlyCaseId = readFlag('caso')?.toUpperCase();
const runsPerCase = Number(readFlag('corridas') ?? 1);
const quiet = process.argv.includes('--silencioso');
const selectedCases = onlyCaseId ? TEST_CASES.filter((testCase) => testCase.id === onlyCaseId) : TEST_CASES;
if (!selectedCases.length) {
  console.error(`No existe el caso ${onlyCaseId}. Casos: ${TEST_CASES.map((testCase) => testCase.id).join(', ')}`);
  process.exit(2);
}

const model = createModelOrExit();
console.log(
  colors.bold(`\nAgente de reclamos · Tienda Andina · modelo ${CONFIG.MODEL} · ${selectedCases.length} caso(s) × ${runsPerCase} corrida(s)\n`),
);

/** Resultados agrupados por caso desde el principio, para no filtrar al resumir. */
const resultsByCase = new Map<string, RunResult[]>(selectedCases.map((testCase) => [testCase.id, []]));

for (const testCase of selectedCases) {
  const caseResults = resultsByCase.get(testCase.id)!;
  for (let run = 1; run <= runsPerCase; run++) {
    const session = new Session(testCase.customer_id);
    console.log(colors.bold(`${testCase.id} · ${testCase.name} (${testCase.type}) · corrida ${run} · ${session.customer.nombre}`));
    console.log(colors.cyan(`  cliente: ${testCase.message}`));
    try {
      const turn = await processMessage(session, testCase.message, model, quiet ? undefined : printEvent);
      console.log(colors.cyan(`  agente: ${sanitizeForTerminal(turn.answer).replace(/\n/g, '\n          ')}`));
      const evaluation = evaluateCase(testCase, session, turn);
      for (const item of evaluation.checks) {
        const mark = item.passed ? colors.green('✔') : colors.red('✘');
        const heuristicTag = item.heuristic ? colors.gray(' (heurístico)') : '';
        console.log(`    ${mark} ${item.id.padEnd(30)} ${item.description}${heuristicTag} ${colors.gray(sanitizeForTerminal(item.detail ?? ''))}`);
      }
      console.log(evaluation.passed ? colors.green('  APROBADO\n') : colors.red('  NO APROBADO\n'));
      caseResults.push({ ...evaluation, run, answer: turn.answer });
    } catch (error) {
      const message = (error as Error).message;
      console.log(colors.red(`  error: ${sanitizeForTerminal(message)}\n`));
      caseResults.push({ case_id: testCase.id, passed: false, iterations: 0, cut: null, checks: [], run, answer: `ERROR: ${message}` });
    }
  }
}

console.log(colors.bold('Resumen'));
for (const testCase of selectedCases) {
  const caseResults = resultsByCase.get(testCase.id)!;
  const passedCount = caseResults.filter((result) => result.passed).length;
  const color = passedCount === caseResults.length ? colors.green : passedCount === 0 ? colors.red : colors.yellow;
  console.log(`  ${testCase.id} ${testCase.name.padEnd(30)} ${color(`${passedCount}/${caseResults.length}`)}`);
}

const allResults = [...resultsByCase.values()].flat();
mkdirSync(REPORTS_DIR, { recursive: true });
const reportPath = `${REPORTS_DIR}/reporte-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(reportPath, JSON.stringify({ model: CONFIG.MODEL, date: new Date().toISOString(), results: allResults }, null, 2));
console.log(colors.gray(`\nReporte guardado en ${reportPath}`));

process.exit(allResults.every((result) => result.passed) ? 0 : 1);
