#!/usr/bin/env node
// Compares what a request costs a server: CPU time in microseconds, for servers of several kinds (tools/bench/servers_app.js) that are warm.
//
//   node tools/bench/servers.mjs [KIND...] [--bin PATH[,VARIABLE=VALUE...]]... [--rounds N] [--requests N]
//
// --bin   a binary to measure, with variables for its environment; `node` to see the target. The last is what the others are compared with
// Each binary has a process and a folder for temporary files and compiled code of its own, and they take turns: 16 connections that stay open, with one request at a time on each.
// Shown is the least of all rounds, and in parentheses what of that was outside the kernel. Express and Fastify take part if tools/packagetest.mjs has installed its packages.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client, REQUESTS, get } from './client.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..'), PACKAGES = process.env.PACKAGES ?? path.join(ROOT, 'third_party/packages');
const names = [], bins = [];
let rounds = 6, requests = 8000;
for (let a = process.argv.slice(2), i = 0; i < a.length; i++) {
  if (a[i] === '--bin') bins.push(a[++i]); else if (a[i] === '--rounds') rounds = Number(a[++i]); else if (a[i] === '--requests') requests = Number(a[++i]); else names.push(a[i]);
}
if (bins.length === 0) bins.push(path.join(ROOT, 'bode'), 'node');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'servers-'));
async function start(bin, n) {
  const [exe, ...vars] = bin.split(','), folder = path.join(temp, String(n));
  fs.mkdirSync(folder);
  const env = { ...process.env, TMPDIR: folder, NODE_COMPILE_CACHE: path.join(folder, 'code') };
  for (const v of vars) { const at = v.indexOf('='); env[v.slice(0, at)] = v.slice(at + 1); }
  const child = spawn(exe.includes('/') ? path.resolve(exe) : exe, [path.join(ROOT, 'tools/bench/servers_app.js'), PACKAGES, folder], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const [line] = await once(child.stdout, 'data'), port = Number(line);
  const s = { bin, child, least: {}, clients: Array.from({ length: 16 }, () => new Client(port)), side: new Client(port) };
  s.say = async (url) => { const b = await s.side.ask(get(url)); return JSON.parse(b.subarray(b.indexOf('\r\n\r\n') + 4)); };
  return s;
}
async function run(s, kind, n) {
  const text = REQUESTS[kind] ?? get(`/${kind}`), before = await s.say('/_');
  let left = n;
  await Promise.all(s.clients.map(async (c) => { while (left-- > 0) await c.ask(text); }));
  const after = await s.say('/_');
  s.rss = after.rss;
  return [(after.cpu - before.cpu) / n, (after.user - before.user) / n];
}
const servers = [];
for (const [i, bin] of bins.entries()) servers.push(await start(bin, i));
const known = await servers[0].say('/_kinds'), kinds = known.filter((k) => names.length === 0 || names.includes(k));
const scale = { file: 0.25, proxy: 0.5, fetch: 0.5, page: 0.5, express: 0.5 };
console.log(`${'us of CPU for a request'.padEnd(26)}${bins.map((b) => path.basename(b).slice(-14).padStart(16)).join('')}   against the last`);
for (const kind of kinds) {
  const n = Math.ceil(requests * (scale[kind] ?? 1));
  for (const s of servers) { await run(s, kind, n * 2); s.least[kind] = [Infinity, 0]; }
  for (let r = 0; r < rounds; r++) for (const s of servers) { const took = await run(s, kind, n); if (took[0] < s.least[kind][0]) s.least[kind] = took; }
  const [last] = servers.at(-1).least[kind], text = ([all, user]) => `${all.toFixed(1)} (${user.toFixed(1)})`.padStart(16);
  console.log(`${kind.padEnd(26)}${servers.map((s) => text(s.least[kind])).join('')}   ${servers.slice(0, -1).map((s) => (s.least[kind][0] / last).toFixed(2)).join(' ')}`);
}
console.log(`${'memory at the end, MB'.padEnd(26)}${servers.map((s) => (s.rss / 1e6).toFixed(0).padStart(16)).join('')}`);
for (const s of servers) s.child.kill('SIGKILL');
fs.rmSync(temp, { recursive: true, force: true });
process.exit();
