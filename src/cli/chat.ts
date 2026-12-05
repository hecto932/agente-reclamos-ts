// Chat por terminal con traza del bucle. Uso: npm run chat -- [CLI-001|CLI-002|CLI-003]
import { createInterface } from 'node:readline/promises';
import { processMessage } from '../agent/loop.js';
import { Session } from '../agent/session.js';
import { CUSTOMERS, isCustomerId } from '../domain/mock-data.js';
import { colors, createModelOrExit, printEvent, sanitizeForTerminal } from './terminal.js';

const EXIT_COMMAND = 'salir';

const customerId = process.argv[2]?.toUpperCase() ?? 'CLI-001';
if (!isCustomerId(customerId)) {
  console.error(`Cliente inválido. Usa uno de: ${Object.keys(CUSTOMERS).join(', ')}`);
  process.exit(2);
}

const model = createModelOrExit();
const session = new Session(customerId);
const terminal = createInterface({ input: process.stdin, output: process.stdout });
console.log(colors.bold(`\nSesión ${session.id} · ${session.customer.nombre} (${customerId}) · escribe "${EXIT_COMMAND}" para terminar\n`));

while (true) {
  const text = (await terminal.question(colors.cyan('tú › '))).trim();
  if (!text) continue;
  if (text === EXIT_COMMAND) break;
  try {
    const turn = await processMessage(session, text, model, printEvent);
    console.log(colors.green(`agente › ${sanitizeForTerminal(turn.answer)}\n`));
  } catch (error) {
    console.log(colors.red(`error: ${sanitizeForTerminal((error as Error).message)}\n`));
  }
}

console.log(
  colors.gray(
    `Propuestas pendientes: ${session.pendingProposals.length} · Casos escalados: ${session.escalatedCases.length} · Llamadas: ${session.log.length}`,
  ),
);
terminal.close();
