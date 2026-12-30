#!/usr/bin/env node
// Does a built-in function keep hold of the objects it works with? Every built-in function is called with proxies whose every property is a fresh object that
// nothing else holds, and before each one is handed out the program asks for a collection, which overwrites what it frees (BODE_GC=dead).
// A function that forgot to hold something ends the process, or reads what was overwritten. Nothing is compared: only that no process dies.
//
//   node tools/holdtest.mjs [--bin PATH] [--part I/N] [--seconds N] [--modules util,crypto,...]
//
// It goes on after each function that ends the process, and names them all. Works in an empty folder of its own, as functions of modules get names of files.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const o = { bin: path.resolve(import.meta.dirname, '../bode'), part: '0/1', seconds: 600, modules: '' };
for (let a = process.argv.slice(2), i = 0; i < a.length; i += 2) o[a[i].slice(2)] = a[i + 1];
o.bin = path.resolve(o.bin);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'holdtest-')), end = Date.now() + o.seconds * 1000;
let from = 0, bad = 0, done = false;
while (!done && Date.now() < end) {
  // (a function that takes long with such arguments is left out after a minute)
  const r = spawnSync(o.bin, ['--expose-gc', '--no-warnings', path.join(import.meta.dirname, 'holdtest_calls.js'), o.part, String(from), ...(o.modules ? [o.modules] : [])],
    { cwd: dir, env: { ...process.env, BODE_GC: 'dead,100000' }, timeout: Math.min(60000, Math.max(1000, end - Date.now())), killSignal: 'SIGKILL', encoding: 'utf8', maxBuffer: 1 << 28 });
  done = (r.stdout ?? '').includes('all done');
  if (done) break;
  const last = [...(r.stderr ?? '').matchAll(/^@(\d+) (.*)$/gm)].at(-1);
  if (!last || Number(last[1]) <= from) { console.log(`does not start: ${r.status ?? r.signal} ${(r.stderr ?? r.error?.message ?? '').slice(-400)}`); bad++; break; }
  const slow = r.error?.code === 'ETIMEDOUT';
  if (!slow || Number(last[1]) === from + 1) {
    if (!slow) bad++;
    console.log(slow ? `slow: ${last[2]}` : `${last[2]}: ${r.signal ?? `exit ${r.status}`} ${(r.stderr.match(/blood trap.*|panic.*|FATAL.*|SyntaxError.*/) ?? [''])[0].slice(0, 200)}`);
    from = Number(last[1]);
  } else from = Number(last[1]) - 1;
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(`${done ? 'all functions called' : `stopped at function ${from}`}, ${bad} ended the process`);
process.exit(bad || !done ? 1 : 0);
