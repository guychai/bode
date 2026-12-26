#!/usr/bin/env node
// Finds the piece of machine code that makes a program go wrong.
//
//   node tools/jitbisect.mjs [--bode PATH] [--limit SECONDS] [--always] -- program.js [arguments...]
//
// The program must end with code 0 without the JIT and with another one, or too late, with it, and do the same in each run. The JIT is
// allowed to make fewer and fewer pieces of code (BODE_JIT=N) until the last one that matters is found and described.
import { spawnSync } from 'node:child_process';

const all = process.argv.slice(2), cut = all.indexOf('--');
const args = all.slice(0, cut), command = all.slice(cut + 1);
const option = (name, value) => { const i = args.indexOf(name); return i < 0 ? value : args[i + 1]; };
const bode = option('--bode', './bode'), timeout = Number(option('--limit', 60)) * 1000, always = args.includes('--always') ? 'always,' : '';
if (cut < 0 || command.length === 0) { console.error('usage: jitbisect.mjs [--bode PATH] [--limit SECONDS] [--always] -- program.js'); process.exit(2); }

const run = (jit) => spawnSync(bode, command, { env: { ...process.env, BODE_JIT: jit }, timeout, killSignal: 'SIGKILL', encoding: 'utf8', maxBuffer: 1 << 28 });
const good = (n) => run(`${always}${n}`).status === 0;

if (run('off').status !== 0) { console.error('It fails without the JIT as well.'); process.exit(1); }
let low = 0, high = 1;
while (good(high)) {
  low = high;
  high *= 4;
  if (high > 1e8) { console.error('It does not fail.'); process.exit(1); }
}
while (high - low > 1) {
  const middle = Math.floor((low + high) / 2);
  if (good(middle)) low = middle; else high = middle;
  console.error(`${low} pieces are good, ${high} are not`);
}
const { stderr } = run(`${always}${high},log`), lines = stderr.split('\n').filter((l) => /^jit: .* at \d+/.test(l));
console.log(`piece ${high}: ${lines.at(-1)}`);
