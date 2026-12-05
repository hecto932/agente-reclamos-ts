// Única instancia del motor del agente, que corre EN ESTA PESTAÑA (src/web/engine.ts, compilado en ../build/engine.js).
// No hay API propia: el motor llama directo a api.anthropic.com con la key del visitante.
import { createEngine } from '../build/engine.js';

export const engine = createEngine();
