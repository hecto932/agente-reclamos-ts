// scripts/record-replays.ts: lo que protege a quien graba (su key nunca queda en un archivo del repositorio).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { serializeReplay } from '../../scripts/record-replays.js';
import type { Replay } from '../../src/web/replays/types.js';

const RECORDING_API_KEY = 'sk-ant-api03-keyDeQuienGraba_1234567890';

const replayWith = (message: string) =>
  ({ case_id: 'C1', model: 'm', recorded_at: '2026-12-05T00:00:00.000Z', session: {}, events: [{ type: 'error', message }], history: [] }) as unknown as Replay;

test('serializeReplay reemplaza la key de quien graba antes de escribir', () => {
  const serialized = serializeReplay(replayWith(`fallo con ${RECORDING_API_KEY}`), RECORDING_API_KEY);
  assert.ok(!serialized.includes('sk-ant-'));
  assert.match(serialized, /fallo con \[key\]/);
  assert.ok(serialized.endsWith('}\n'));
});

test('serializeReplay se niega a guardar si queda cualquier otra cosa con forma de key', () => {
  assert.throws(() => serializeReplay(replayWith('otra key: sk-ant-api03-deOtraCuenta_1234567890'), RECORDING_API_KEY), /contiene algo parecido a una key/);
  // También si el texto solo menciona el prefijo: prefiere no guardar antes que arriesgar.
  assert.throws(() => serializeReplay(replayWith('tu key empieza con sk-ant-'), RECORDING_API_KEY), /contiene algo parecido a una key/);
});
