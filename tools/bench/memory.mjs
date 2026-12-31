#!/usr/bin/env node
// Compares how much memory real programs and servers take, in MB: those of programs.mjs and servers_app.js. Needs Linux.
//
//   node tools/bench/memory.mjs [NAME...] [--bin PATH[,VARIABLE=VALUE...]]... [--rounds N] [--jobs N] [--idle SECONDS] [--requests N]
//
// --bin   a binary to measure, with variables for its environment; `node` to see the target. The first is what the others are compared with
// Names are those of programs.mjs, or `server hello` and so on; `server` takes all servers, `server all` is one after the other in one process.
// For each binary there are four numbers, medians: what the program took at most and what it had when it ended, each as RSS and as what is its own. A server ends after a burst of
// requests over 64 connections and 10 s without any. *Own* is what no other process can use and the system cannot read again from a file: that is what counts against the limit
// of a container. RSS counts the executable as well, and memory that is mapped twice (bode's machine code) twice. The most of what is own is the largest of samples, taken every 10 ms.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { DIR, PROGRAMS, install } from './list.mjs';
import { Client, KINDS, REQUESTS, get } from './client.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..'), names = [], bins = [], o = { rounds: 3, jobs: 1, idle: 10, requests: 6000 };
for (let a = process.argv.slice(2), i = 0; i < a.length; i++) {
  if (a[i] === '--bin') bins.push(a[++i]); else if (a[i].startsWith('--') && a[i].slice(2) in o) o[a[i].slice(2)] = Number(a[++i]); else names.push(a[i]);
}
if (bins.length === 0) bins.push(path.join(ROOT, 'bode'), 'node');
install();
const all = [...Object.keys(PROGRAMS), 'server all', ...KINDS.map((k) => `server ${k}`)];
const wanted = all.filter((n) => names.length === 0 || names.some((x) => n.startsWith(x)));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-'));

const kb = (text, name) => Number(new RegExp(`^${name}:\\s+(\\d+) kB`, 'm').exec(text)?.[1] ?? 0) / 1024;
const own = (rollup) => kb(rollup, 'Pss_Anon') + kb(rollup, 'Pss_Shmem');
const read = (pid, what) => { try { return fs.readFileSync(`/proc/${pid}/${what}`, 'latin1'); } catch { return ''; } }; // (it may have ended)
/** Looks at a process until it ends. */
async function watch(child) {
  let most = 0;
  while (child.exitCode === null && child.signalCode === null) { most = Math.max(most, own(read(child.pid, 'smaps_rollup'))); await sleep(10); }
  return most;
}
let folders = 0;
function run(bin, args, options, extra) {
  // (a folder for each binary would do for compiled code, but runs at the same time must not share one)
  const [exe, ...vars] = bin.split(','), folder = path.join(temp, String(folders++)), env = { ...process.env, TMPDIR: folder, ...extra };
  fs.mkdirSync(folder);
  for (const v of vars) { const at = v.indexOf('='); env[v.slice(0, at)] = v.slice(at + 1); }
  return { child: spawn(exe.includes('/') ? path.resolve(exe) : exe, [...args(folder)], { env, ...options }), folder };
}
async function program(bin, name) {
  const file = path.join(temp, `end-${folders}`);
  const { child } = run(bin, () => ['--require', path.join(import.meta.dirname, 'memory_at_end.cjs'), ...PROGRAMS[name]], { cwd: DIR, stdio: 'ignore' }, { MEMORY_AT_END: file });
  const most = await watch(child), end = fs.readFileSync(file, 'latin1');
  if (child.exitCode !== (name === 'jest' ? 1 : 0)) console.error(`${bin} ${name}: exit ${child.exitCode ?? child.signalCode}`);
  return [kb(end, 'VmHWM'), Math.max(most, own(end)), kb(end, 'VmRSS'), own(end)];
}
async function server(bin, name) {
  const { child } = run(bin, (folder) => [path.join(import.meta.dirname, 'servers_app.js'), DIR, folder], { stdio: ['ignore', 'pipe', 'inherit'] });
  const [line] = await once(child.stdout, 'data'), most = watch(child), clients = Array.from({ length: 64 }, () => new Client(Number(line)));
  for (const kind of name === 'all' ? KINDS : [name]) {
    let left = o.requests;
    const text = REQUESTS[kind] ?? get(`/${kind}`);
    await Promise.all(clients.map(async (c) => { while (left-- > 0) await c.ask(text); }));
  }
  await sleep(o.idle * 1000);
  const status = read(child.pid, 'status'), rollup = read(child.pid, 'smaps_rollup');
  child.kill('SIGKILL');
  for (const c of clients) c.socket.destroy();
  return [kb(status, 'VmHWM'), await most, kb(status, 'VmRSS'), own(rollup)];
}

const work = [], found = new Map();
for (let k = 0; k < o.rounds; k++) for (const n of wanted) for (let b = 0; b < bins.length; b++) work.push([(b + k) % bins.length, n]);
await Promise.all(Array.from({ length: o.jobs }, async () => {
  while (work.length > 0) {
    const [b, n] = work.shift(), key = `${b} ${n}`, r = await (n.startsWith('server ') ? server(bins[b], n.slice(7)) : program(bins[b], n));
    if (!found.has(key)) found.set(key, []);
    found.get(key).push(r);
  }
}));
fs.rmSync(temp, { recursive: true, force: true });

const median = (a) => a.sort((x, y) => x - y)[a.length >> 1], WIDTH = 30, sums = bins.map(() => [0, 0, 0, 0]);
console.log(`${'MB'.padEnd(18)}${bins.map((b) => b.replace(/^.*\/(?=[^/,]*\/[^/,]*(,|$))/, '').slice(-WIDTH + 2).padStart(WIDTH)).join('')}\n${' '.repeat(18)}${bins.map(() => 'most   own    end   own'.padStart(WIDTH)).join('')}   over the first`);
for (const n of wanted) {
  const rows = bins.map((_, b) => [0, 1, 2, 3].map((k) => median(found.get(`${b} ${n}`).map((r) => r[k]))));
  rows.forEach((r, b) => r.forEach((x, k) => { sums[b][k] += Math.log(x / rows[0][k]); }));
  console.log(`${n.padEnd(18)}${rows.map((r) => r.map((x) => x.toFixed(0).padStart(6)).join(' ').padStart(WIDTH)).join('')}   ${rows.slice(1).map((r) => r.map((x, k) => (x / rows[0][k]).toFixed(2)).join(' ')).join(' | ')}`);
}
console.log(`${'all'.padEnd(18 + WIDTH * bins.length)}   ${sums.slice(1).map((s) => s.map((x) => Math.exp(x / wanted.length).toFixed(2)).join(' ')).join(' | ')}`);
process.exit();
