// The programs that programs.mjs and memory.mjs measure: those of tests/packages, which tools/packagetest.mjs installs, and the larger ones of tools/profile/large.mjs.
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..'), LARGE = path.join(ROOT, 'tools/profile/large.mjs');
/** Where they run. */
export const DIR = path.join(ROOT, 'third_party/packages');
export function install() { if (spawnSync('node', [path.join(ROOT, 'tools/packagetest.mjs'), '--list'], { stdio: ['ignore', 'ignore', 'inherit'] }).status !== 0) process.exit(1); }
const load = (n) => ['-e', `require(${JSON.stringify(n)})`];
export const PROGRAMS = {
  start: ['-e', '0'], 'load jsdom': load('jsdom'), 'load typescript': load('typescript'), 'load eslint': load('eslint'), 'load babel': load('@babel/preset-env'),
  jsdom: ['programs/jsdom.js'], webpack: ['programs/webpack.js'], css: ['programs/css.mjs'], misc: ['programs/misc.js'],
  // (one of its tests fails, on purpose)
  jest: ['node_modules/jest/bin/jest.js', '--rootDir', 'suites', '--testMatch', '**/jest.test.cjs', '-i', '--no-cache'],
  tsc: ['node_modules/typescript/bin/tsc', '--noEmit', '--strict', '--skipLibCheck', '--types', 'node', 'suites/enum.ts'],
};
for (const n of ['eslint', 'prettier', 'babel', 'tsc', 'serve']) PROGRAMS[`large ${n}`] = [LARGE, n];
