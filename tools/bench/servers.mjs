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
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..'), PACKAGES = process.env.PACKAGES ?? path.join(ROOT, 'third_party/packages');
const names = [], bins = [];
let rounds = 6, requests = 8000;
for (let a = process.argv.slice(2), i = 0; i < a.length; i++) {
  if (a[i] === '--bin') bins.push(a[++i]); else if (a[i] === '--rounds') rounds = Number(a[++i]); else if (a[i] === '--requests') requests = Number(a[++i]); else names.push(a[i]);
}
if (bins.length === 0) bins.push(path.join(ROOT, 'bode'), 'node');

const HEAD = 'Host: localhost\r\nUser-Agent: Mozilla/5.0 (X11; Linux x86_64) bench\r\nAccept: text/html,application/json;q=0.9,*/*;q=0.8\r\nAccept-Encoding: gzip, deflate\r\nAccept-Language: en\r\nConnection: keep-alive\r\n';
const post = (url, body) => `POST ${url} HTTP/1.1\r\n${HEAD}Content-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body}`, get = (url) => `GET ${url} HTTP/1.1\r\n${HEAD}\r\n`;
const REQUESTS = { json: post('/json', '{"from":"bench","list":[1,2,3],"deep":{"a":"b"}}'), express: get('/express/users/42?q=1'), fastify: get('/fastify/users/42?q=1') };

/** Where an answer ends, or -1 if it is not whole. */
function endOf(b) {
  const at = b.indexOf('\r\n\r\n');
  if (at < 0) return -1;
  const m = /\r\ncontent-length: (\d+)/i.exec(b.toString('latin1', 0, at));
  if (m !== null) { const end = at + 4 + Number(m[1]); return b.length >= end ? end : -1; }
  return b.length >= 5 && b.toString('latin1', b.length - 5) === '0\r\n\r\n' ? b.length : -1;
}
class Client {
  constructor(port) { this.socket = net.connect(port, '127.0.0.1').setNoDelay(true); this.had = []; this.size = 0; this.need = 0; this.socket.on('data', (d) => this.take(d)); this.socket.on('error', (e) => this.fail?.(e)); this.socket.on('close', () => this.fail?.(new Error('the server closed a connection'))); }
  take(d) {
    this.had.push(d); this.size += d.length;
    if (this.size < this.need) return;
    const b = this.had.length === 1 ? d : Buffer.concat(this.had), end = endOf(b);
    if (end < 0) { this.had = [b]; return; }
    this.had = []; this.size = 0; this.need = end; // the next is as long, more or less
    if (!b.subarray(0, 12).equals(OK)) { this.fail(new Error(b.toString('latin1', 0, 200))); return; }
    this.done(b);
  }
  ask(text) { return new Promise((done, fail) => { this.done = done; this.fail = fail; this.need = 0; this.socket.write(text); }); }
}
const OK = Buffer.from('HTTP/1.1 200');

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
