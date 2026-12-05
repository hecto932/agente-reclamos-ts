// Empaqueta el motor del agente para el navegador en public/build/engine.js.
//   npm run build:web            una vez
//   tsx scripts/build-web.ts --watch   (lo usa npm run dev)
import { build } from 'esbuild';
import { webBuildOptions } from './web-build-options.js';

await build(webBuildOptions());
