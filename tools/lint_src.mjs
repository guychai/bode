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

/** What is wrong, a line for each. */
export function lintSource(dir = src) {
  const problems = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.blood') || f.startsWith('node_lib')) continue;
    fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '');
      for (const { find, say } of RULES) if (find.test(code)) problems.push(`src/${f}:${i + 1}: ${say}`);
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
