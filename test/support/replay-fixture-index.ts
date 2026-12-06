// Sustituto de src/web/replays/index.ts en la e2e (ver replayFixturePlugin): una grabación ficticia de C2.
import { buildFixtureReplay } from './replay-fixture.js';

export const REPLAYS = [await buildFixtureReplay()];
