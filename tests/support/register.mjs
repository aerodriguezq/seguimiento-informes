// Arranque de las pruebas sin instalar nada extra: Node 22 ya entiende
// TypeScript (quita los tipos), y estos ganchos (1) resuelven los imports
// './x.js' del código a su './x.ts' y (2) cambian las dos librerías que
// hablan con el exterior -- la base de datos (Neon) y Google -- por dobles
// de prueba (tests/support/fakes.mjs). Ninguna prueba toca la red.
import { register } from 'node:module';

register('./hooks.mjs', import.meta.url);
