// Desarrollo local: recompila el motor del navegador al guardar y sirve public/ en http://localhost:3000.
import { context } from 'esbuild';
import { startLocalServer } from '../src/server/local-server.js';
import { webBuildOptions } from './web-build-options.js';

const engineBuild = await context(webBuildOptions());
await engineBuild.rebuild();
await engineBuild.watch();
startLocalServer();
