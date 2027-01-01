#!/usr/bin/env node
// Runs tests/smoke/*.js, each in a process of its own. One that has a NAME.txt beside it, and does not read that itself, has to print what is there: what Node prints.
//
//   node tools/smoketest.mjs [NAME...] [--bin PATH] [--jobs N] [--timeout MS] [--gc MODE]
//
// --gc sets BODE_GC, for example `always,3000`. Programs that measure memory, need a certain speed or go as deep as the stack allows are left out then:
// they would take hours, or measure the mode.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..'), DIR = path.join(ROOT, 'tests/smoke');
const names = [], o = { bin: path.join(ROOT, 'bode'), jobs: Math.min(2, os.cpus().length), timeout: 300000, gc: '' };
for (let a = process.argv.slice(2), i = 0; i < a.length; i++) {
  if (a[i] === '--bin') o.bin = path.resolve(a[++i]);
  else if (a[i] === '--jobs') o.jobs = Number(a[++i]);
  else if (a[i] === '--timeout') o.timeout = Number(a[++i]);
  else if (a[i] === '--gc') o.gc = a[++i];
  else names.push(a[i].replace(/\.js$/, ''));
}
const NOT_WITH_GC = /^(deep.*|memory.*|message_flood|basic)$/;
const tests = fs.readdirSync(DIR).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3))
  .filter((n) => (names.length === 0 || names.includes(n)) && !(o.gc && NOT_WITH_GC.test(n)));
if (tests.length === 0) { console.error('no such test'); process.exit(2); }

/** Where two texts are not the same, or undefined. */
function differs(have, want) {
  if (have === want) return undefined;
  const a = have.split('\n'), b = want.split('\n'), i = b.findIndex((l, k) => l !== a[k]);
  return i < 0 ? `prints more than ${b.length} lines` : `line ${i + 1} is not that of Node:\n  ${b[i]}\n  ${a[i]}`;
}
function run(name) {
  // what Node printed here is for everybody to read
  const kept = path.join(DIR, `${name}.txt`);
  if (fs.existsSync(kept) && [ROOT, os.homedir()].some((p) => p.length > 1 && fs.readFileSync(kept, 'utf8').includes(p))) return { why: `${name}.txt has a path of this machine in it` };
  return new Promise((resolve) => {
    // basic.js is about the engine alone
    const args = [...(name === 'basic' ? ['--engine'] : []), path.join('tests/smoke', `${name}.js`)];
    const child = spawn(o.bin, args, { cwd: ROOT, env: o.gc ? { ...process.env, BODE_GC: o.gc } : process.env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    const wanted = path.join(DIR, `${name}.txt`), prints = fs.existsSync(wanted) && !fs.readFileSync(path.join(DIR, `${name}.js`), 'utf8').includes('.txt');
    let text = '', printed = '', late = false;
    const stop = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} };
    const timer = setTimeout(() => { late = true; stop(); }, o.timeout);
    if (prints) child.stdout.setEncoding('utf8').on('data', (d) => { printed += d; });
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { text = (text + d).slice(-20000); });
    child.on('error', (e) => { clearTimeout(timer); resolve({ why: e.message }); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      stop();
      if (code === 0 && !late) return resolve({ why: prints && differs(printed, fs.readFileSync(wanted, 'utf8')) || undefined });
      resolve({ why: `${late ? 'timeout' : signal ?? `exit ${code}`}\n${text.slice(-4000)}`, stack: nativeStack(text) });
    });
  });
}
/** The first lines of the stack that a crash of the engine leaves, and what is said before it. */
function nativeStack(text) {
  const lines = text.split('\n'), at = lines.findIndex((l) => /^ *#0 +0x/.test(l));
  return at < 0 ? undefined : lines.slice(Math.max(0, at - 3), at + 40).join('\n');
}
let next = 0;
const failed = [];
await Promise.all(Array.from({ length: o.jobs }, async () => {
  while (next < tests.length) {
    const name = tests[next++], { why, stack } = await run(name);
    if (why !== undefined) { failed.push({ name, how: why.split('\n', 1)[0].replace(/:$/, ''), stack }); console.log(`${name}: ${why}`); }
  }
}));
// (once more at the end, where nobody cuts it off who looks at the last lines only)
for (const { name, stack } of failed) if (stack) console.log(`${name}:\n${stack}`);
console.log(`${tests.length} run${o.gc ? ` with BODE_GC=${o.gc}` : ''}, ${failed.length} failed${failed.length > 0 ? `: ${failed.map((f) => `${f.name} (${f.how})`).join(', ')}` : ''}`);
if (failed.length > 0) process.exitCode = 1;
