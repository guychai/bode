// What the tools have in common that compare Intl of bode with that of Node in all locales (datefuzz.mjs, numfuzz.mjs): both run the same script, which prints
// a line for each format, and the lines have to be equal.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/** Random numbers that depend on a seed only: `below(n)`, and `of(list)` for one of a list. */
export function dice(seed) {
  let s = seed | 0;
  const below = (n) => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
  return { below, of: (list) => list[below(list.length)] };
}
/** Prints the line for a format, in ASCII. */
export const print = (n, what, result) => console.log(`${n} ${what} => ${JSON.stringify(result)}`.replace(/[^ -~]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));
/** What is in lib/internal/intl/shared.js. */
export function shared() {
  const module = { exports: {} };
  new Function('module', readFileSync(new URL('../lib/internal/intl/shared.js', import.meta.url), 'utf8'))(module);
  return module.exports;
}
const allLocales = () => shared().locales.split('|').flatMap((line) => { const [language, ...rest] = line.split(' '); return [language, ...rest.map((r) => `${language}-${r}`)]; });

/**
 * Compares for the options of the command line, and ends the process; a side that prints less than it should has failed. `file` is the script itself, `usual` how many formats each locale has before the random
 * ones, and `child(locales, seed, count, from)` prints the lines from the one numbered `from`.
 */
export async function compare(file, usual, child) {
  const args = process.argv.slice(2);
  if (args[0] === '--child') { child(args[4].split(','), +args[1], +args[2], +args[3]); return; } // (process.exit would lose what a busy reader has not taken yet)

  const o = { count: 20000, seed: 1, bin: './bode', node: process.execPath, jobs: 2, show: 20 }, wanted = [];
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith('--')) { wanted.push(args[i]); continue; }
    const name = args[i].slice(2);
    if (!Object.hasOwn(o, name)) throw new Error(`unknown option ${args[i]}`);
    o[name] = typeof o[name] === 'number' ? +args[++i] : args[++i];
  }
  const run = (bin, locales, seed, count, from) => new Promise((resolve) => {
    const p = spawn(path.resolve(bin), [file, '--child', seed, count, from, locales.join(',')], { stdio: ['ignore', 'pipe', 'pipe'] }), out = [], err = [];
    p.stdout.on('data', (d) => out.push(d)); p.stderr.on('data', (d) => err.push(d));
    p.on('close', (code, signal) => resolve({ lines: Buffer.concat(out).toString().split('\n').slice(0, -1), failed: code === 0 ? undefined : `${signal ?? code} ${Buffer.concat(err).toString().trim().split('\n').slice(0, 5).join(' ')}` }));
  });
  const locales = wanted.length ? wanted : allLocales(), blocks = [], SIZE = 40;
  for (let i = 0; i < locales.length; i += SIZE) blocks.push(locales.slice(i, i + SIZE));
  let tried = 0, different = 0, crashes = 0;
  await Promise.all(Array.from({ length: o.jobs }, async () => {
    for (let block; (block = blocks.pop()) !== undefined;) {
      const seed = o.seed + blocks.length, count = Math.ceil(o.count / Math.ceil(locales.length / SIZE)), total = block.length * usual + count, ours = await run(o.bin, block, seed, count, 0), theirs = [];
      // V8 stops the process on a few patterns that lose the year; it goes on behind these
      while (theirs.length < total) {
        const { lines, failed } = await run(o.node, block, seed, count, theirs.length);
        theirs.push(...lines);
        if (failed === undefined && theirs.length !== total) throw new Error(`Node printed ${theirs.length} lines of ${total}`);
        if (failed === undefined) break;
        if (!failed.startsWith('SIG')) throw new Error(`Node failed: ${failed}`);
        theirs.push(undefined);
        crashes++;
      }
      tried += theirs.length;
      if (ours.failed !== undefined) { different++; console.log(`bode failed: ${ours.failed}, after ${ours.lines.at(-1)}`); }
      else if (ours.lines.length !== total) { different++; console.log(`bode printed ${ours.lines.length} lines of ${total}`); }
      for (let i = 0; i < ours.lines.length; i++) {
        if (theirs[i] === undefined || theirs[i] === ours.lines[i]) continue;
        if (different++ >= o.show) continue;
        const at = theirs[i].indexOf(' => ');
        console.log(`${theirs[i].slice(0, at)}\n  Node: ${theirs[i].slice(at + 4)}\n  bode: ${ours.lines[i].slice(at + 4)}`);
      }
    }
  }));
  console.log(`${tried} formats, ${different} different${crashes ? `, ${crashes} left out as they stop Node` : ''}`);
  process.exit(different ? 1 : 0);
}
