// Punto de entrada local: levanta la UI interactiva en http://localhost:3000
import { createAnthropicModel } from './agent/model.js';
import { startLocalServer } from './server/local-server.js';
import { createSessionStore } from './server/session-store.js';

startLocalServer(createAnthropicModel, createSessionStore());
