#!/usr/bin/env node
// Refuses what the compiler lets pass in src/ and what is known to go wrong. test262.mjs, nodetest.mjs and jitfuzz.mjs run it first.
//
//   node tools/lint_src.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const RULES = [
  // A vector without a capacity is taken for a constant, and its clone shares the memory. The elements of a short array lie in the array itself, in such a vector.
  { find: /\belems\s*\.\s*(?:clone)\s*\(/, say: 'the clone of a list of elements may share its memory: use vm.elems_copy(o)' },
];

// `vm.jit.words` is shared by all of the JIT, and each file names its places in it. These take more than one.
const WORDS = { THIS: 2, UNDEF: 2, CHARS: 128, LENGTH: 2, KEY: 2, VALUE: 2, ARROW: 2, REACTION: 6, THENLESS: 32, GROW: 64, SCOPES: 16 };

/** What is wrong, a line for each. */
export function lintSource(dir = src) {
  const problems = [], words = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.blood') || f.startsWith('node_lib')) continue;
    fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '');
      for (const { find, say } of RULES) if (find.test(code)) problems.push(`src/${f}:${i + 1}: ${say}`);
      const [, name, at] = /\bconst WORDS_([A-Z]+): \w+ = (\d+)/.exec(code) ?? [];
      for (let k = 0; name && k < (WORDS[name] ?? 1); k++) {
        const other = words[+at + k];
        if (other) problems.push(`src/${f}:${i + 1}: word ${+at + k} of vm.jit.words is that of WORDS_${other}, too`);
        words[+at + k] = name;
      }
    });
  }
  return problems;
}

/** Ends the program if there is something. */
export function expectSource() {
  const problems = lintSource();
  for (const p of problems) console.error(p);
  if (problems.length) process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) expectSource();
