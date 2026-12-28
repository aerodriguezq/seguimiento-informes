import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FAKES = new URL('./fakes.mjs', import.meta.url).href;
const MOCKED = new Set(['@neondatabase/serverless', 'google-auth-library']);

export async function resolve(specifier, context, nextResolve) {
  if (MOCKED.has(specifier)) return { url: `${FAKES}?lib=${encodeURIComponent(specifier)}`, shortCircuit: true };
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && specifier.endsWith('.js') && context.parentURL) {
    const tsUrl = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL);
    if (existsSync(fileURLToPath(tsUrl))) return { url: tsUrl.href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
