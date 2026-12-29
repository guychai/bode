#!/usr/bin/env node
// Runs tests/addons/*: native addons of our own, for what Node's tests leave out, above all several engines in one process. Each test runs in Node
// too, and has to print the same there.
//
//   node tools/addontest.mjs [NAME...] [--bin PATH] [--timeout MS] [--rounds N]
//
// It needs a compiler for C and C++, and Node's headers from third_party/node. BODE_GC is passed on.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..'), DIR = path.join(ROOT, 'tests/addons');
const NODE_DIR = process.env.BODE_NODE_TESTS || path.join(ROOT, 'third_party/node');
const names = [], o = { bin: path.join(ROOT, 'bode'), timeout: 120000, rounds: undefined };
for (let a = process.argv.slice(2), i = 0; i < a.length; i++) {
  if (a[i] === '--bin') o.bin = path.resolve(a[++i]);
  else if (a[i] === '--timeout') o.timeout = Number(a[++i]);
  else if (a[i] === '--rounds') o.rounds = a[++i];
  else names.push(a[i]);
}
const tests = fs.readdirSync(DIR).filter((n) => names.length === 0 || names.includes(n));
if (tests.length === 0) { console.error('no such test'); process.exit(2); }

let bad = 0;
for (const name of tests) {
  const dir = path.join(DIR, name), out = path.join(dir, 'build');
  fs.mkdirSync(out, { recursive: true });
  for (const f of fs.readdirSync(dir)) {
    if (!/\.cc?$/.test(f)) continue;
    const to = path.join(out, f.replace(/\.cc?$/, '.node')), cpp = f.endsWith('.cc');
    if ((fs.statSync(to, { throwIfNoEntry: false })?.mtimeMs ?? 0) > fs.statSync(path.join(dir, f)).mtimeMs) continue;
    execFileSync(cpp ? 'g++' : 'gcc', ['-shared', '-fPIC', '-pthread', '-O1', ...(cpp ? ['-w', '-std=gnu++20', '-fno-exceptions'] : ['-Wall']), ...['src', 'deps/uv/include', 'deps/v8/include'].map((d) => `-I${path.join(NODE_DIR, d)}`),
      `-DNODE_GYP_MODULE_NAME=${name}`, path.join(dir, f), '-o', `${to}.new`], { stdio: ['ignore', 'inherit', 'inherit'] });
    fs.renameSync(`${to}.new`, to);
  }
  const flags = /^\/\/ Flags: (.*)/.exec(fs.readFileSync(path.join(dir, 'test.js'), 'utf8'))?.[1].split(' ') ?? [];
  const run = (bin) => {
    const r = spawnSync(bin, [...flags, path.join('tests/addons', name, 'test.js'), ...(o.rounds ? [o.rounds] : [])], { cwd: ROOT, encoding: 'utf8', timeout: o.timeout, killSignal: 'SIGKILL' });
    return `${r.stdout}${r.stderr.replace(/^\(node:\d+\)/gm, '(node:PID)')}${r.error ? r.error.message : r.signal ?? `exit ${r.status}`}`;
  };
  // (Node itself crashes about once in a hundred runs of `objects`, which says nothing about bode, for which there is no second try)
  let wanted = run(process.execPath);
  for (let i = 0; i < 3 && /SIG(SEGV|ABRT|ILL|TRAP|BUS)$/.test(wanted); i++) { console.log(`     Node crashed in ${name}, once more`); wanted = run(process.execPath); }
  const got = run(o.bin);
  if (wanted === got) { console.log(`ok   ${name}`); continue; }
  bad++;
  console.log(`FAIL ${name}\n--- Node\n${wanted}\n--- bode\n${got}`);
}
process.exitCode = bad > 0 ? 1 : 0;
