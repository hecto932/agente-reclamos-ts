// Archivo generado por scripts/record-replays.ts (npm run record:replays): no editar a mano.
// Cada import es una corrida real de un caso de prueba; esbuild las mete en public/build/engine.js
// (la CSP no permite fetch al propio sitio, así que no se sirven como JSON aparte).
import type { Replay } from './types.js';
import replayC1 from './C1.json' with { type: 'json' };
import replayC2 from './C2.json' with { type: 'json' };
import replayC3 from './C3.json' with { type: 'json' };
import replayC4 from './C4.json' with { type: 'json' };
import replayC5 from './C5.json' with { type: 'json' };
import replayC6 from './C6.json' with { type: 'json' };
import replayC7 from './C7.json' with { type: 'json' };
import replayC8 from './C8.json' with { type: 'json' };

export const REPLAYS: readonly Replay[] = [replayC1, replayC2, replayC3, replayC4, replayC5, replayC6, replayC7, replayC8] as unknown as Replay[];
