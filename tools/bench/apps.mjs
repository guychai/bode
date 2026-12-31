#!/usr/bin/env node
// Compares whole server applications (tools/bench/apps: Express, Koa, NestJS, Fastify, Apollo, socket.io, http-proxy, React, Hono with SQLite), each with a mix of requests.
//
//   node tools/bench/apps.mjs [NAME...] [--bin PATH[,VARIABLE=VALUE...]]... [--seconds N] [--rounds N] [--starts N] [--idle SECONDS] [--share N] [--each] [--profile ROWS] [--layers ROWS]
//
// --bin      a binary to measure, with variables for its environment; `node` to see the target. The last is what the others are compared with
// --seconds  how long each round takes, at full speed and under steady load (default 2)
// --share    the steady load, as a part of what the slowest of the binaries can do (default 0.5). It is the same for all
// --each     instead of all that: the processor time of each kind of request in the mix, alone
// --profile  instead of all that: the functions in which most time goes, each binary beside the others, in microseconds of a request
// --layers   the same by samples from outside (sample.c), which also see shared code, the engine and the system: whose time it is and of which kind (layers.mjs), the median of all
//            rounds, each with --seconds of samples. With BODE_JIT=ops for bode also by instruction. Needs Linux on x86-64 and `cc`
//
// First each application is started a few times, up to its first answer. Then all binaries stay up and take turns: requests over 16 connections as fast as answers come, for the
// processor time of a request (the least of the rounds, of the process with all its threads) and the requests in a second (the most); and requests at fixed moments, over 64 connections, for the time to an
// answer (all rounds together). That counts from the moment when a request was due, so that a server that stands still does not hide what waits. Memory is what is the process's own (see memory.mjs), the
// most of it and after --idle seconds without requests. Before all that the answers are compared with those of the last binary.
//
// The packages are installed into third_party/apps (not committed), without their install scripts.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client, get, post } from './client.mjs';
import { copies } from './copies.mjs';
import { COLUMNS, layers } from './layers.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..'), FROM = path.join(ROOT, 'tools/bench/apps'), DIR = path.join(ROOT, 'third_party/apps');
const names = [], bins = [], o = { seconds: 2, rounds: 4, starts: 5, idle: 10, share: 0.5, profile: 0, layers: 0 };
let each = false;
for (let a = process.argv.slice(2), i = 0; i < a.length; i++) {
  if (a[i] === '--bin') bins.push(a[++i]); else if (a[i] === '--each') each = true; else if (a[i].startsWith('--') && a[i].slice(2) in o) o[a[i].slice(2)] = Number(a[++i]); else names.push(a[i]);
}
if (bins.length === 0) bins.push(path.join(ROOT, 'bode'), 'node');

fs.mkdirSync(DIR, { recursive: true });
fs.cpSync(FROM, DIR, { recursive: true });
const wanted = fs.readFileSync(path.join(FROM, 'package.json'), 'utf8'), stamp = path.join(DIR, '.installed');
if (!fs.existsSync(stamp) || fs.readFileSync(stamp, 'utf8') !== wanted) {
  console.error('installing the packages');
  if (spawnSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: DIR, stdio: ['ignore', 2, 2] }).status !== 0) process.exit(1);
  fs.writeFileSync(stamp, wanted);
}
const files = new Map(copies(bins, DIR).map((file, i) => [bins[i], file]));

/** One of 16 to 64 users, with a connection of its own. */
class User extends Client {
  async head(text, name) { const b = await this.ask(text); return new RegExp(`^${name}: ([^;\\r]*)`, 'im').exec(b.toString('latin1', 0, b.indexOf('\r\n\r\n')))?.[1]; }
}
const form = (url, body, more) => post(url, body, more, 'application/x-www-form-urlencoded'), json = JSON.stringify;
const query = (text, variables) => post('/', json({ query: text, variables }));
const upload = Buffer.concat([Buffer.from(post('/upload', 'x'.repeat(4 << 20), '', 'application/octet-stream'), 'latin1')]);
/**
 * The applications: what a user does first, and then the requests, one after the other, over and over. `same` are those whose answers have nothing that belongs to a user or a moment.
 */
const APPS = {
  shop: { enter: async (u) => { u.more = `Cookie: sid=${await u.head(get('/'), 'set-cookie').then((c) => c.slice(4))}\r\n`; },
    mix: (u) => [get('/?page=2', u.more), get('/product/7', u.more), get('/style.css', u.more), form('/basket', 'id=7&count=2', u.more), get('/basket', u.more), get('/product/31', u.more)], same: [0, 1, 2, 5] },
  notes: { mix: () => [get('/'), get('/notes?tag=ember'), get('/notes/4'), post('/notes/5', json({ name: 'a note', text: 'changed & <kept>', tags: ['new'] }), '', undefined, 'PUT')], same: [0, 1, 2, 3] },
  nest: { mix: () => [get('/products?from=20&count=20'), get('/products/12'), post('/products/orders', json({ product: 3, count: 2, note: 'soon', tags: ['a', 'b'] }), 'X-Key: open\r\n'), get('/products/77')], same: [0, 1, 2, 3] },
  accounts: { enter: async (u) => { const b = await u.ask(post('/login', json({ name: 'ann', word: 'pass' }))); u.more = `Authorization: Bearer ${JSON.parse(b.subarray(b.indexOf('\r\n\r\n') + 4)).token}\r\n`; },
    mix: (u) => [get('/products?from=5', u.more), get('/products/9', u.more), post('/orders', json({ note: 'x', lines: [{ id: 1, count: 2 }, { id: 5, count: 1 }] }), u.more), post('/login', json({ name: 'ann', word: 'pass' }))], same: [0, 1, 2] },
  graph: { mix: () => [query('query L($n: Int) { products(first: $n) { id name price tags author { name products { id name } } } }', { n: 10 }), query('{ product(id: 7) { id name text stock author { id name mail } } }'),
    query('mutation C($to: Change!) { change(to: $to) { id stock } }', { to: { id: 4, stock: 11 } }), query('query T($t: String) { products(tag: $t, first: 5) { ...P } } fragment P on Product { id name price }', { t: 'ember' })], same: [0, 1, 2, 3] },
  chat: { chat: true },
  passage: { behind: true, mix: () => [...Array(9).fill(get('/list')), upload, ...Array(9).fill(get('/list')), get('/large')], same: [0, 9, 19] },
  pages: { mix: () => [get('/?from=0'), get('/?from=60&theme=dark')], same: [0, 1] },
  stock: { mix: () => [get('/products?above=20'), get('/products/8'), post('/sales', json({ id: 8, count: 1 })), get('/products?above=50')], same: [0, 3] },
};
const { io } = createRequire(path.join(DIR, 'x.js'))('socket.io-client');
/** A user of the chat; a request is a message to all in the room, up to the server's answer, or a list of what was there. */
class Talker {
  constructor(port, n) { this.socket = io(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true, reconnection: false, query: { room: `r${n >> 2}` } }); }
  ask(i) { return i % 8 === 7 ? this.socket.emitWithAck('history', { count: 20 }) : this.socket.emitWithAck('say', { at: i, text: 'what was said here is not of great importance, but it goes to all in the room '.repeat(4) }); }
}

const target = spawn(process.execPath, [path.join(DIR, 'target.js')], { stdio: ['ignore', 'pipe', 'inherit'] }), [behind] = await once(target.stdout, 'data');
const now = () => performance.now(), read = (pid, what) => { try { return fs.readFileSync(`/proc/${pid}/${what}`, 'latin1'); } catch { return ''; } };
/** Processor time in ms, of all threads. */
const cpu = (pid) => { const f = read(pid, 'stat').replace(/^.*\) /, '').split(' '); return (Number(f[11]) + Number(f[12])) * 10; };
const own = (pid) => ['Pss_Anon', 'Pss_Shmem'].reduce((sum, k) => sum + Number(new RegExp(`^${k}:\\s+(\\d+) kB`, 'm').exec(read(pid, 'smaps_rollup'))?.[1] ?? 0) / 1024, 0);

let quiet = false;
async function start(bin, name, options = [], sampler = null) {
  const [exe, ...vars] = files.get(bin).split(','), env = { ...process.env, NODE_ENV: 'production' };
  for (const v of vars) { const at = v.indexOf('='); env[v.slice(0, at)] = v.slice(at + 1).replaceAll(';', ','); }
  const gc = { us: 0, n: 0, last: '' };
  if (sampler) env.BODE_JIT = [env.BODE_JIT, 'map'].filter(Boolean).join();
  const args = [exe, ...options, '--require', path.join(DIR, 'keep.js'), path.join(DIR, `${name}.js`), String(behind).trim()];
  if (sampler) args.unshift(...sampler.command);
  const from = now(), child = spawn(args[0], args.slice(1), { env, stdio: ['ignore', 'pipe', sampler?.log ?? (/log/.test(env.BODE_GC) ? 'pipe' : quiet ? 'ignore' : 'inherit')] });
  if (!sampler && child.stderr) { let rest = ''; child.stderr.on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) { const m = /^gc: (\d+) us.*stops before (\d+)/.exec(x); if (m) { gc.us += Number(m[1]) + Number(m[2]); gc.n++; gc.last = x; } } }); }
  quiet = true; // what it warns of, it does each time
  const [port] = await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(() => { throw new Error(`${bin} ${name}: it ended`); })]);
  return { bin, name, child, port: Number(port), from, users: [], gc };
}
async function enter(s, count) {
  const app = APPS[s.name];
  while (s.users.length < count) {
    const u = app.chat ? new Talker(s.port, s.users.length) : new User(s.port);
    s.users.push(u);
    await app.enter?.(u);
    if (app.chat) { u.do = (i) => u.ask(i); continue; }
    const mix = app.mix(u);
    u.do = (i) => u.ask(mix[i % mix.length]);
  }
}
const leave = async (s) => { s.child.kill('SIGKILL'); for (const u of s.users) { u.fail = undefined; if (APPS[s.name].chat) u.socket.disconnect(); else u.socket.destroy(); } await once(s.child, 'exit'); };
/** As fast as answers come. */
async function rush(s, seconds, only) {
  const from = now(), had = cpu(s.child.pid), { us, n: times } = s.gc;
  let n = 0;
  await Promise.all(s.users.slice(0, 16).map(async (u, k) => { for (let i = k; now() - from < seconds * 1000; i++) { await u.do(only ?? i); n++; } }));
  return { cpu: (cpu(s.child.pid) - had) * 1000 / n, rate: n * 1000 / (now() - from), gc: (s.gc.us - us) / n, every: n / (s.gc.n - times) };
}
/** `rate` requests a second, at fixed moments. */
async function steady(s, seconds, rate, times) {
  const free = [...s.users], waits = [], from = now(), all = Math.floor(seconds * rate);
  let sent = 0, open = 0, k = 0;
  const go = (u) => {
    const due = waits.shift();
    if (due === undefined) { free.push(u); return; }
    open++;
    u.do(k++).then(() => { times.push(now() - due); open--; go(u); }, (e) => { throw e; });
  };
  // (timers are a millisecond off: this looks at the clock all the time)
  while (sent < all || open > 0 || waits.length > 0) {
    for (const t = now() - from; sent < all && sent * 1000 / rate <= t; sent++) { waits.push(from + sent * 1000 / rate); if (free.length > 0) go(free.shift()); }
    await new Promise(setImmediate);
  }
}
/** Where the time goes: the functions of both binaries by name and file, with the time in them but not in what they call. */
async function profiles(name) {
  const all = new Map(), files = new Map(), sums = bins.map(() => 0);
  for (const [b, bin] of bins.entries()) {
    const dir = fs.mkdtempSync(path.join(DIR, '.profile-'));
    const s = await start(bin, name, ['--cpu-prof', `--cpu-prof-dir=${dir}`, '--cpu-prof-interval', '500']);
    await enter(s, 16);
    const from = now();
    let n = 0;
    await Promise.all(s.users.map(async (u, k) => { for (let i = k; now() - from < o.seconds * 4000; i++) { await u.do(i); n++; } }));
    for (const u of s.users) u.fail = undefined;
    s.child.kill('SIGTERM');
    await once(s.child, 'exit');
    for (const u of s.users) if (APPS[name].chat) u.socket.disconnect(); else u.socket.destroy();
    const p = JSON.parse(fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'utf8')), nodes = new Map(p.nodes.map((f) => [f.id, f.callFrame]));
    fs.rmSync(dir, { recursive: true });
    // (the second half, when all is warm; a request then costs what one costs over the whole time, or a bit less)
    const half = (p.startTime + p.endTime) / 2;
    let at = p.startTime, busy = 0;
    const add = (map, key, us) => { let l = map.get(key); if (l === undefined) map.set(key, l = bins.map(() => 0)); l[b] += us; };
    const share = 2 / n;
    p.samples.forEach((id, i) => {
      at += p.timeDeltas[i];
      const f = nodes.get(id);
      if (at < half || f.functionName === '(idle)') return;
      const us = p.timeDeltas[i] * share, file = f.url.replace(/^.*node_modules\//, '').replace(/^file:.*\//, './') || '(engine)';
      busy += us;
      add(files, /^node:|^\(/.test(file) ? file : file.split('/').slice(0, file.startsWith('@') ? 2 : 1).join('/'), us);
      add(all, `${f.functionName || '(anonymous)'} ${file}`, us);
    });
    sums[b] = busy;
  }
  const print = (map, rows) => { for (const [k, l] of [...map].sort((x, y) => Math.max(...y[1]) - Math.max(...x[1])).slice(0, rows)) console.log(`${k.slice(-70).padEnd(72)}${l.map((v) => v.toFixed(2).padStart(10)).join('')}`); };
  console.log(`\n${name}: `.padEnd(73) + sums.map((v) => v.toFixed(1).padStart(10)).join(''));
  print(files, o.profile >> 1);
  console.log('');
  print(all, o.profile);
}
/** Samples of each binary in turns, while 16 users ask as fast as they get answers. */
async function sampled(name) {
  const dir = fs.mkdtempSync(path.join(DIR, '.layers-')), program = path.join(dir, 'sample'), got = bins.map(() => []);
  if (spawnSync('cc', ['-O2', '-o', program, path.join(ROOT, process.env.STEPS ? 'tools/bench/sim/steps.c' : 'tools/bench/sample.c')], { stdio: 'inherit' }).status !== 0) process.exit(1);
  for (let r = 0; r < o.rounds; r++) for (const b of r % 2 ? [...bins.keys()].reverse() : bins.keys()) {
    const at = path.join(dir, 'samples'), exe = files.get(bins[b]).split(',')[0], log = fs.openSync(`${at}.log`, 'w');
    const s = await start(bins[b], name, path.basename(exe).startsWith('node') ? ['--perf-basic-prof'] : [], { command: [program, process.env.STEPS ?? String(Math.ceil(o.seconds * 1800)), at], log });
    await enter(s, 16);
    // machine code for all that is hot: that takes longer than for `rush`
    await rush(s, Math.max(process.env.STEPS ? 12 : 6, o.seconds));
    s.child.kill('SIGUSR1');
    const from = now();
    let n = 0, ended = false, began = !process.env.STEPS;
    s.child.once('exit', (...why) => { ended = true; if (process.env.STEPS) console.log('it ended:', ...why, fs.readFileSync(`${at}.log`, 'latin1').split('\n').filter((l) => !l.startsWith('jit: ')).slice(-12).join('\n')); });
    if (process.env.STEPS) for (const u of s.users) u.socket.on('error', () => { ended = true; });
    const watch = setInterval(() => { if (!began && fs.existsSync(`${at}.began`)) { began = true; n = 0; } ended ||= fs.existsSync(`${at}.maps`); }, 5);
    await Promise.all(s.users.map(async (u, k) => { for (let i = k; !ended; i++) { await u.do(i); n++; } }));
    clearInterval(watch);
    const us = (now() - from) * 1000 / n;
    await leave(s);
    fs.closeSync(log);
    if (process.env.STEPS) {
      fs.mkdirSync(path.join(ROOT, 'out'), { recursive: true });
      const to = path.join(ROOT, 'out', `b${b}`); fs.writeFileSync(`${to}.count`, String(n));
      for (const e of ['', '.log', '.maps', '.code']) if (fs.existsSync(at + e)) fs.copyFileSync(at + e, `${to}.steps${e}`);
      console.log(`${bins[b]}: ${fs.statSync(at).size / 8} places, ${n} requests`);
      const x = spawnSync(process.execPath, ['--max-old-space-size=6000', path.join(ROOT, 'tools/bench/sim/replay.mjs'), `${to}.steps`, String(n)], { encoding: 'utf8' }); console.log(x.stdout + x.stderr.slice(-1500));
      spawnSync('sh', ['-c', `zstd -q -3 --rm ${to}.steps ${to}.steps.log`]);
    } else got[b].push(layers(at, exe, us));
    for (const f of fs.readdirSync(dir)) if (f.startsWith('samples')) fs.rmSync(path.join(dir, f));
  }
  fs.rmSync(dir, { recursive: true });
  if (process.env.STEPS) return;
  const value = (b, what, key, column) => middle(got[b].map((t) => t[what].get(key)?.[column] ?? 0));
  const print = (what, columns, rows) => {
    // (small packages together would hide which they are: what costs next to nothing is left out)
    const keys = [...new Set(got.flat().flatMap((t) => [...t[what].keys()]))].map((k) => [k, Math.max(...bins.map((_, b) => value(b, what, k, 'all')))]).filter(([, v]) => v >= 0.05).sort((x, y) => y[1] - x[1]).slice(0, rows);
    if (keys.length === 0) return;
    console.log(`\n${`${name}: ${what}`.padEnd(64)}${bins.map((_, b) => columns.map((c) => (columns.length > 1 ? c : `(${b + 1})`).padStart(10)).join('')).join('  |')}`);
    // (files end with what tells them apart, names of C++ begin with it)
    for (const [k] of keys) console.log(`${(what === 'others' ? k.slice(0, 62) : k.slice(-62)).padEnd(64)}${bins.map((_, b) => columns.map((c) => value(b, what, k, c).toFixed(2).padStart(10)).join('')).join('  |')}`);
  };
  console.log(`\n${name}, microseconds of a request: ${bins.map((b, i) => `(${i + 1}) ${b}`).join(', ')}`);
  print('layers', COLUMNS, o.layers);
  print('functions', bins.length > 1 ? ['all'] : COLUMNS, o.layers);
  print('instructions', bins.length > 1 ? ['all'] : COLUMNS, o.layers);
  print('others', ['all'], o.layers);
}
const body = (b) => b.subarray(b.indexOf('\r\n\r\n') + 4).toString('latin1'), middle = (l) => l.toSorted((a, b) => a - b)[l.length >> 1];
const shown = (x) => (x < 10 ? x.toFixed(2) : x < 100 ? x.toFixed(1) : x.toFixed(0));

console.log(`${''.padEnd(34)}${bins.map((b) => b.replace(/^.*\/(?=[^/,]*\/[^/,]*(,|$))/, '').slice(-14).padStart(16)).join('')}   against the last`);
let wrong = 0;
for (const name of Object.keys(APPS).filter((n) => names.length === 0 || names.includes(n))) {
  quiet = false;
  const app = APPS[name], row = (what, values) => console.log(`${`${name}: ${what}`.padEnd(34)}${values.map((v) => shown(v).padStart(16)).join('')}   ${values.slice(0, -1).map((v) => (v / values.at(-1)).toFixed(2)).join(' ')}`);
  if (o.profile > 0) { await profiles(name); continue; }
  if (o.layers > 0) { await sampled(name); continue; }
  if (each) {
    const servers = [];
    for (const bin of bins) { const s = await start(bin, name); servers.push(s); await enter(s, 16); await rush(s, o.seconds * 2); }
    const kinds = app.mix?.(servers[0].users[0]).map((r) => (typeof r === 'string' ? r : r.toString('latin1', 0, 60))) ?? Array(8).fill('say').with(7, 'history');
    for (const [i, kind] of kinds.entries()) {
      if (kinds.indexOf(kind) !== i) continue;
      const least = servers.map(() => Infinity);
      for (let r = 0; r < o.rounds; r++) for (const [b, s] of servers.entries()) least[b] = Math.min(least[b], (await rush(s, o.seconds / 2, i)).cpu);
      row(kind.slice(0, kind.indexOf(' HTTP') >>> 0).slice(0, 24), least);
    }
    for (const s of servers) await leave(s);
    continue;
  }
  const starts = bins.map(() => []);
  for (let k = 0; k <= o.starts; k++) for (const [b, bin] of bins.entries()) {
    const s = await start(bin, name);
    await enter(s, 1);
    await s.users[0].do(0);
    if (k > 0) starts[b].push(now() - s.from); // (the first reads from the disk)
    await leave(s);
  }
  row('first answer, ms', starts.map(middle));
  const servers = [];
  for (const bin of bins) { const s = await start(bin, name); servers.push(s); s.most = 0; s.watch = setInterval(() => { s.most = Math.max(s.most, own(s.child.pid)); }, 50); await enter(s, 16); }
  if (app.same) {
    const answers = [];
    for (const s of servers) { const l = []; for (const i of app.same) l.push(body(await s.users[0].do(i))); answers.push(l); }
    for (const [b, l] of answers.entries()) l.forEach((text, i) => { if (text !== answers.at(-1)[i]) { wrong++; console.log(`${name}: ${bins[b]} answers request ${app.same[i]} otherwise:\n${text.slice(0, 600)}\nand not\n${answers.at(-1)[i].slice(0, 600)}`); } });
  }
  for (const s of servers) { await rush(s, Number(process.env.WARM ?? o.seconds * 2)); s.cpu = Infinity; s.rate = 0; s.times = []; s.all = []; }
  if (process.env.WARM) {
    for (const s of servers) { if (/DROP/.test(s.bin)) s.child.kill('SIGUSR2'); await rush(s, Number(process.env.WARM)); }
    for (let r = 0; r < o.rounds; r++) for (const s of r % 2 ? servers.toReversed() : servers) s.all.push(await rush(s, o.seconds));
    row('CPU of a request, median', servers.map((s) => middle(s.all.map((g) => g.cpu)))); row('the least', servers.map((s) => Math.min(...s.all.map((g) => g.cpu))));
    row('requests a second, median', servers.map((s) => middle(s.all.map((g) => g.rate))));
    if (servers.some((s) => s.gc.n)) { row('of it collections, us', servers.map((s) => middle(s.all.map((g) => g.gc)))); row('requests for a collection', servers.map((s) => middle(s.all.map((g) => g.every)))); }
    row('memory, MB', servers.map((s) => own(s.child.pid)));
    for (const s of servers) { if (s.gc.last) console.log(s.bin, s.gc.last); clearInterval(s.watch); await leave(s); }
    continue;
  }
  for (let r = 0; r < o.rounds; r++) for (const s of servers) { const got = await rush(s, o.seconds); s.cpu = Math.min(s.cpu, got.cpu); s.rate = Math.max(s.rate, got.rate); }
  row('CPU of a request, us', servers.map((s) => s.cpu));
  row('requests a second', servers.map((s) => s.rate));
  const rate = Math.min(...servers.map((s) => s.rate)) * o.share;
  for (const s of servers) { await enter(s, 64); await steady(s, 1, rate, []); }
  for (let r = 0; r < o.rounds; r++) for (const s of servers) await steady(s, o.seconds, rate, s.times);
  for (const s of servers) s.times.sort((a, b) => a - b);
  for (const p of [0.5, 0.99]) row(`${p * 100}th at ${rate.toFixed(0)}/s, ms`, servers.map((s) => s.times[Math.floor(s.times.length * p)]));
  await sleep(o.idle * 1000);
  row('memory at most, MB', servers.map((s) => s.most));
  row(`memory after ${o.idle} s, MB`, servers.map((s) => own(s.child.pid)));
  for (const s of servers) { clearInterval(s.watch); await leave(s); }
}
target.kill('SIGKILL');
if (wrong > 0) console.log(`${wrong} answers differ`);
process.exit(wrong > 0 ? 1 : 0);
