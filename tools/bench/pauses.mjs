#!/usr/bin/env node
// How long a request waits for the collector, in a server with many living objects: while others make garbage, and after a burst, when the program is at rest and gives back memory
// just when the request comes.
//
//   node tools/bench/pauses.mjs [--objects N]... [--bin PATH[,VARIABLE=VALUE...]]... [--tries N] [--patience MS]
//
// --objects   millions of small objects that live (default 1, which are about 100 MB in bode)
// --tries     how many requests are sent at different moments of the rest (default 9)
// --patience  how long after a burst to wait for a rest (default 25000; for those that never do half a second more than the others needed)
//
// A server that nobody asks anything uses no time, unless it cleans up: the system says how long its main thread has run, in /proc. A first burst shows how long a rest takes, and after the others the
// request comes when a part of that has passed. Name a binary that rests first: the others get as much time. The request comes over a connection of its own that was open before.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client, get } from './client.mjs';

const o = { objects: [], bin: [], tries: 9, patience: 25000 };
for (let a = process.argv.slice(2), i = 0; i < a.length; i++) {
  const k = a[i].replace(/^--/, '');
  if (!(k in o)) throw new Error(`unknown option ${a[i]}`);
  if (Array.isArray(o[k])) o[k].push(k === 'bin' ? a[++i] : Number(a[++i])); else o[k] = Number(a[++i]);
}
if (o.objects.length === 0) o.objects.push(1);
if (o.bin.length === 0) o.bin.push('./bode');

/** The server: /work makes garbage, / only answers. */
const APP = String.raw`
const kept = [], millions = Number(process.argv[1]);
for (let i = 0; i < millions * 500; i++) { const part = []; for (let k = 0; k < 1000; k++) part.push({ id: i * k, on: true, next: { a: i, b: k, c: null } }); kept.push(part); }
let sum = 0;
require('node:http').createServer((q, r) => {
  if (q.url === '/work') { const l = []; for (let i = 0; i < 10000; i++) l.push({ id: i, text: i, next: undefined }); sum += l.length; }
  const body = String(kept.length); r.setHeader('Content-Length', body.length); r.end(body);
}).listen(0, '127.0.0.1', function () { console.log(this.address().port); });
`;
const now = () => performance.now(), middle = (l) => l.toSorted((a, b) => a - b)[l.length >> 1], ms = (x) => (x === undefined ? '-' : x < 10 ? x.toFixed(1) : x.toFixed(0)).padStart(9);
/** For each size: when a rest began after a burst, in ms. */
const known = new Map();

async function measure(bin, millions) {
  const [exe, ...vars] = bin.split(','), env = { ...process.env, ...Object.fromEntries(vars.map((v) => [v.slice(0, v.indexOf('=')), v.slice(v.indexOf('=') + 1)])) };
  const child = spawn(exe.includes('/') ? path.resolve(exe) : exe, ['--max-old-space-size=8000', '-e', APP, String(millions)], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const ran = () => Number(fs.readFileSync(`/proc/${child.pid}/task/${child.pid}/schedstat`, 'latin1').split(' ')[0]) / 1e6;
  const [port] = await once(child.stdout, 'data'), connect = async () => { const c = new Client(Number(port)); await c.ask(get('/')); return c; };
  const workers = await Promise.all([connect(), connect()]), probe = await connect();
  const wait = async () => { const t = now(); await probe.ask(get('/')); return now() - t; };
  const burst = async () => { let left = Math.max(60, millions * 60); await Promise.all(workers.map(async (w) => { while (left-- > 0) await w.ask(get('/work')); })); return now(); };
  // under load
  const loaded = [];
  let busy = true;
  const load = burst().then(() => { busy = false; });
  while (busy) { loaded.push(await wait()); await sleep(1); }
  await load;
  const quiet = [];
  for (let i = 0; i < 20; i++) { quiet.push(await wait()); await sleep(5); }
  /** Waits until the idle server works for more than a moment: when that was, or undefined. */
  const rests = async (from, until) => {
    await sleep(100);
    for (const had = ran(); now() - from < until; await sleep(1)) if (ran() - had > 1.5) return now() - from;
  };
  const start = await burst(), from = await rests(start, known.has(millions) ? known.get(millions) + 500 : o.patience);
  let length = 0;
  if (from !== undefined) {
    known.set(millions, from);
    // it is over when nothing was done for a while
    for (let had = ran(), quiet = now(); now() - quiet < 60; await sleep(1)) { const n = ran(); if (n !== had) { had = n; quiet = now(); length = now() - start - from; } }
  }
  const waits = [];
  for (let i = 0; i < o.tries; i++) {
    // (when it begins depends on how long the last collection took)
    const s = await burst(), at = await rests(s, known.get(millions) * (from === undefined ? 1 : 3) + 500);
    if (at !== undefined) await sleep(length * i / o.tries);
    // (it did not rest this time, though it does)
    if (at !== undefined || from === undefined) waits.push(await wait());
  }
  child.kill();
  await once(child, 'exit');
  return { quiet: middle(quiet), loaded: Math.max(...loaded), rest: from === undefined ? undefined : length, from, median: middle(waits), worst: Math.max(...waits), waits };
}
console.log('ms                                        usual  most under load   rest from      it takes   request then: median   worst');
for (const n of o.objects) {
  for (const b of o.bin) {
    const r = await measure(b, n);
    console.log(`${`${n} million, ${b}`.slice(-38).padEnd(38)}${ms(r.quiet)}${ms(r.loaded).padStart(17)}${ms(r.from).padStart(12)}${ms(r.rest).padStart(14)}${ms(r.median).padStart(23)}${ms(r.worst)}   ${r.waits.map((x) => x.toFixed(0)).join(' ')}`);
  }
}
