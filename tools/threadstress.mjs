// Starts and ends workers of many kinds all the time, and looks whether anything is left of them.
//
//   ./bode --expose-gc tools/threadstress.mjs [seconds] [how many at once] [seed] [addons | starts | messages]
//
// With `addons` half of them use the native addons of tests/addons, which `node tools/addontest.mjs` builds, and node:ffi with --experimental-ffi. The
// addons' accounts of what they made and freed have to come out even.
//
// With `starts` it starts programs of its own instead, one after the other, which only make a few workers at the same moment, with one to three different
// environments, and end: what the first ones make for all is made once in a program, so a long run says nothing about it. The tables that
// they begin with are checked, if the binary has the library's image.
//
// With `messages` the workers are sent messages of all sizes up to 100 MB (bytes, texts, buffers that move, ports), which they answer with a sum of what
// is in them; a third of them end in the middle, by themselves or stopped, with messages on their way in both directions.
//
// Prints the number of workers, results that were wrong, and memory, address space, mappings, threads and descriptors as it goes. Fails when a
// result was wrong, a worker did not end, or descriptors are left.
import { MessageChannel, Worker } from 'node:worker_threads';
import { fstatSync, openSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const [seconds = 30, jobs = 4, seed = 1] = process.argv.slice(2, 5).map(Number);
const names = process.argv[5] === 'addons' ? ['engines', 'objects', ...(process.execArgv.includes('--experimental-ffi') ? ['callbacks'] : [])] : [];
const addons = names.map((name) => createRequire(import.meta.url)(`../tests/addons/${name}/test.js`));
const P = 'const {parentPort:p,workerData:d,Worker}=require("worker_threads"),fs=require("fs");';
/** Its code, what it sends, its exit code, whether it is stopped from outside at some time, and the error that it ends with. */
const kinds = [
  ['p.postMessage(d+1)', (d) => d + 1, 0],
  ['const a=[];for(let i=0;i<3e4;i++)a.push({i,s:"x"+i});let n=0;for(const o of a)n+=o.s.length+o.i;p.postMessage(n+d)', (d) => 450153890 + d, 0],
  ['for(;;);', undefined, 1, true],
  ['throw new Error("wanted")', undefined, 1, false, 'wanted'],
  ['try{process.exit(5)}finally{p.postMessage("no")}', undefined, 5],
  ['setInterval(()=>{},1)', undefined, 1, true],
  ['const a=[];for(let i=0;i<6;i++)a.push(fs.openSync(process.execPath));fs.closeSync(a[2]);require("crypto").pbkdf2("a","b",500,32,"sha256",(e,k)=>p.postMessage(k.toString("hex").slice(0,8)));fs.readFile("/proc/self/stat",()=>{});fs.open("/dev/null",()=>{})', () => 'fa6d2ee2', 0],
  ['const b=[];for(let i=0;i<20;i++)b.push(new ArrayBuffer(1e6));let n=0;const f=(x)=>/(a+)b/.test("aaab"+x);for(let i=0;i<3e3;i++)n+=f(i);p.postMessage(n+d)', (d) => 3000 + d, 0],
  ['const m=new WebAssembly.Memory({initial:10,maximum:20,shared:true});p.postMessage(m.buffer.byteLength);require("net").createServer().listen(0,()=>process.exit(7))', () => 655360, 7],
  ['const w=new Worker("require(\\"worker_threads\\").parentPort.postMessage(1);setInterval(()=>{},9)",{eval:true});w.on("message",(m)=>{p.postMessage(m+d);process.exit(3)})', (d) => 1 + d, 3],
  ['const s=new Int32Array(new SharedArrayBuffer(1e5));const w=new Worker("const{workerData:s,parentPort:p}=require(\\"worker_threads\\");for(let i=0;i<s.length;i++)Atomics.add(s,i,i);p.postMessage(0)",{eval:true,workerData:s});w.on("exit",()=>{let n=0;for(const x of s)n+=x;p.postMessage(n+d)})', (d) => 312487500 + d, 0],
  // stopped while it starts threads and joins them
  ['const go=()=>{const w=new Worker("0",{eval:true});w.on("exit",go);setTimeout(()=>w.terminate(),2)};go();go()', undefined, 1, true],
  // out of memory, while its own thread never listens
  ['new Worker("for(;;);",{eval:true}).on("online",()=>{const a=[];for(;;)a.push({a})})', undefined, 1, false, 'Worker terminated due to reaching memory limit: JS heap out of memory', { maxOldGenerationSizeMb: 32 }],
];
let x = seed; const random = () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) >>> 8) / 0x1000000;
const end = Date.now() + seconds * 1000, open = new Set();
let ended = 0, bad = 0;

function state() {
  const status = readFileSync('/proc/self/status', 'latin1'), of = (name) => Number(new RegExp(`^${name}:\\s*(\\d+)`, 'm').exec(status)[1]);
  return `${ended} ended, ${bad} wrong: ${of('VmRSS') >> 10} MB, address space ${of('VmSize') >> 10} MB, ${readFileSync('/proc/self/maps', 'latin1').split('\n').length - 1} mappings, ${of('Threads')} threads, ${readdirSync('/proc/self/fd').length} descriptors`;
}
function wrong(...what) { bad++; console.log('WRONG', ...what); }
function one(environment = 0, k = Math.floor(random() * kinds.length)) {
  const [code, sends, exit, stop, error, resourceLimits] = kinds[k], d = Math.floor(random() * 1000), early = !stop && random() < 0.15;
  return new Promise((done) => {
    const w = new Worker(P + code, { eval: true, workerData: d, resourceLimits, env: { ...process.env, NODE_KEY: `${environment}` } }), got = [], mine = { k, since: Date.now() };
    open.add(mine);
    w.on('message', (m) => got.push(m));
    w.on('error', (e) => { if (e.message !== error) wrong(k, e.message); });
    if (stop || early) setTimeout(() => w.terminate(), random() * 60);
    w.on('exit', (c) => {
      open.delete(mine); ended++;
      // (Node says 0 for one that was stopped before it began)
      if (c !== exit && !(early && c === 1) && !((early || stop) && c === 0)) wrong(k, 'code', c);
      const want = sends?.(d);
      if (!early && got.length !== (want === undefined ? 0 : 1) || got.length > 0 && got[0] !== want) wrong(k, 'sent', got, 'instead of', want);
      done();
    });
  });
}

if (process.argv[5] === 'starts') {
  let programs = 0;
  const image = spawnSync(process.execPath, ['-e', '0'], { env: { ...process.env, BODE_IMAGE: 'need' } }).status === 0 ? 'check' : '';
  await Promise.all(Array.from({ length: jobs }, async () => {
    while (Date.now() < end) {
      const number = Math.floor(random() * 1e9), args = [...process.execArgv, process.argv[1], '20', '1', `${number}`, 'start'];
      const child = spawn(process.execPath, args, { env: { ...process.env, BODE_IMAGE: image }, stdio: ['ignore', 'pipe', 'pipe'] });
      let text = '';
      for (const s of [child.stdout, child.stderr]) s.on('data', (b) => { text += b; });
      const [code, signal] = await new Promise((r) => child.on('close', (...a) => r(a)));
      programs++;
      if (code !== 0) wrong('program', number, code, signal, text.slice(-2000));
    }
  }));
  console.log(`${programs} programs, ${bad} wrong`);
  process.exit(bad > 0 ? 1 : 0);
}
// ---- messages of all sizes
const reader = `const { parentPort: p, workerData: left } = require('worker_threads'); let n = left;
  const sum = (v) => { if (typeof v === 'string') return v.length + v.charCodeAt(v.length >> 1) + v.charCodeAt(v.length - 1); const b = v instanceof ArrayBuffer ? new Uint8Array(v) : v; return b.length === 0 ? 0 : b.length + b[b.length >> 1] + b[b.length - 1]; };
  p.on('message', ({ id, parts, port, back }) => {
    const answer = [id, parts.reduce((n, v) => n + sum(v), 0)];
    if (port) { port.postMessage(answer); port.close(); } else p.postMessage(back ? [...answer, parts[0]] : answer);
    if (--n === 0) process.exit(4);
  });`;
const sumOf = (v) => (typeof v === 'string' ? v.length + v.charCodeAt(v.length >> 1) + v.charCodeAt(v.length - 1) : v.length === 0 ? 0 : v.length + v[v.length >> 1] + v[v.length - 1]);
const MOST = 100 << 20;
/** All sizes are as likely as others, from 1 byte on: small ones are what a program sends, large ones have ways of their own. */
const size = () => Math.floor(Math.exp(random() * Math.log(MOST)));
let onTheWay = 0, sentBytes = 0, sentCount = 0;
function part(n) {
  if (n < 1 << 22 && random() < 0.4) return (random() < 0.5 ? 'x' : '\u0416').repeat(n >> 1) + String.fromCharCode(65 + Math.floor(random() * 26));
  const b = new Uint8Array(n); b[n >> 1] = Math.floor(random() * 256); b[n - 1] = Math.floor(random() * 256);
  return b;
}
async function talk() {
  const stops = random() < 0.35, byItself = random() < 0.5, count = 3 + Math.floor(random() * 30);
  const w = new Worker(reader, { eval: true, workerData: stops && byItself ? 1 + Math.floor(random() * count) : -1 }), wanted = new Map();
  const mine = { k: 'talk', since: Date.now() }; open.add(mine);
  let over = false, wake = () => {};
  const check = ([id, sum, bytes]) => {
    if (wanted.get(id)?.sum !== sum || bytes !== undefined && sumOf(bytes) !== wanted.get(id).first) wrong('message', id, 'gives', sum, 'instead of', wanted.get(id));
    onTheWay -= wanted.get(id)?.bytes ?? 0; wanted.delete(id); wake();
  };
  w.on('message', check); w.on('messageerror', (e) => wrong('messageerror', e.message)); w.on('error', (e) => wrong('error', e.message));
  const exit = new Promise((done) => { w.on('exit', (code) => { over = true; wake(); done(code); }); });
  for (let id = 0; id < count && !over; id++) {
    const parts = Array.from({ length: random() < 0.7 ? 1 : 1 + Math.floor(random() * 5) }, () => part(1 + size())), bytes = parts.reduce((n, v) => n + v.length, 0), first = sumOf(parts[0]);
    // (what is on its way takes memory: not more than some large ones at a time)
    while (onTheWay > 3 * MOST && wanted.size > 0 && !over) await new Promise((r) => { wake = r; });
    if (over) break;
    const move = [], message = { id, parts, back: random() < 0.3 }; let kept;
    wanted.set(id, { sum: parts.reduce((n, v) => n + sumOf(v), 0), bytes, first }); onTheWay += bytes; sentBytes += bytes; sentCount++;
    if (random() < 0.4) for (const v of parts) if (typeof v !== 'string') move.push(v.buffer);
    if (random() < 0.15) { const { port1, port2 } = new MessageChannel(); message.port = port2; move.push(port2); port1.on('message', check); kept = port1; }
    w.postMessage(message, move);
    for (const v of parts) if (typeof v !== 'string' && move.includes(v.buffer) !== (v.length === 0)) wrong('a buffer that moved has', v.length);
    if (kept) exit.then(() => setTimeout(() => kept.close(), 20));
    if (random() < 0.5) await sleep(0);
  }
  if (stops && !byItself) await sleep(random() * 30); else while (wanted.size > 0 && !over) await new Promise((r) => { wake = r; });
  if (!over) w.terminate();
  const code = await exit;
  if (!stops && wanted.size > 0) wrong(wanted.size, 'messages without an answer');
  if (code !== 1 && code !== 4) wrong('code', code);
  await sleep(30); // (what a port still brings)
  for (const { bytes } of wanted.values()) onTheWay -= bytes;
  wanted.clear();
  open.delete(mine); ended++;
}
setTimeout(() => { for (const o of open) console.log('STUCK', o.k, Date.now() - o.since, 'ms'); console.log(state()); process.reallyExit(2); }, seconds * 1000 + 15000).unref();
if (process.argv[5] === 'start') {
  const environments = 1 + Math.floor(random() * 3), spread = random() < 0.7 ? 0 : 30;
  await Promise.all(Array.from({ length: environments * (2 + Math.floor(random() * 3)) }, async (_, i) => { await sleep(random() * spread); await one(i % environments); }));
  process.exit(bad > 0 ? 1 : 0);
}
if (process.argv[5] === 'messages') {
  const memory = () => Number(/^VmRSS:\s*(\d+)/m.exec(readFileSync('/proc/self/status', 'latin1'))[1]) >> 10, all = () => readdirSync('/proc/self/fd').length;
  await Promise.all(Array.from({ length: jobs }, talk));
  const had = all(), print = setInterval(() => console.log(`${state()}; ${sentCount} messages, ${Math.round(sentBytes / 1048576)} MB`), Math.max(1000, seconds * 200));
  await Promise.all(Array.from({ length: jobs }, async () => { while (Date.now() < end) await talk(); }));
  clearInterval(print);
  for (let i = 0; i < 100 && (all() > had || memory() > 300); i++) { globalThis.gc?.(); await sleep(50); }
  if (all() > had) wrong(all(), 'descriptors, but', had, 'before');
  if (memory() > 300) wrong(memory(), 'MB are left');
  console.log(`${state()}; ${sentCount} messages, ${Math.round(sentBytes / 1048576)} MB`);
  process.exit(bad > 0 ? 1 : 0);
}
// files that nobody else may close
const files = Array.from({ length: 20 }, () => openSync(process.execPath)), inode = fstatSync(files[0]).ino;
const print = setInterval(() => console.log(state()), Math.max(1000, seconds * 200));
// all kinds at once: what the program keeps is there then, such as the epoll descriptor of a loop with much to watch
const count = () => readdirSync('/proc/self/fd').length;
await Promise.all(kinds.map((_, k) => one(0, k)));
const before = count();
let turn = 0;
await Promise.all(Array.from({ length: jobs }, async () => { while (Date.now() < end) if (addons.length > 0 && turn++ % 2 === 0) { const n = turn >> 1; await addons[n % addons.length].one(Math.floor(n / addons.length), random); ended++; } else await one(); }));
clearInterval(print);
// a thread that nobody waited for still has its socket
for (let i = 0; i < 100 && count() > before; i++) await sleep(50);
if (addons.length === 0 && count() > before) wrong(count(), 'descriptors, but', before, 'before');
if (!files.every((f) => fstatSync(f).ino === inode)) wrong('a file of the main thread was closed');
for (const [i, a] of addons.entries()) if (!await a.even()) wrong('the account of', names[i]);
globalThis.gc?.();
console.log(state());
process.exitCode = bad > 0 ? 1 : 0;
