// Starts and ends workers of many kinds all the time, and looks whether anything is left of them.
//
//   ./bode --expose-gc tools/threadstress.mjs [seconds] [how many at once] [seed] [addons | starts]
//
// With `addons` half of them use the native addons of tests/addons, which `node tools/addontest.mjs` builds, and node:ffi with --experimental-ffi. The
// addons' accounts of what they made and freed have to come out even.
//
// With `starts` it starts programs of its own instead, one after the other, which only make a few workers at the same moment, with one to three different
// environments, and end: what the first ones make for all is made once in a program, so a long run says nothing about it. The tables that
// they begin with are checked, if the binary has the library's image.
//
// Prints the number of workers, results that were wrong, and memory, address space, mappings, threads and descriptors as it goes. Fails when a
// result was wrong, a worker did not end, or descriptors are left.
import { Worker } from 'node:worker_threads';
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
setTimeout(() => { for (const o of open) console.log('STUCK', o.k, Date.now() - o.since, 'ms'); console.log(state()); process.reallyExit(2); }, seconds * 1000 + 15000).unref();
if (process.argv[5] === 'start') {
  const environments = 1 + Math.floor(random() * 3), spread = random() < 0.7 ? 0 : 30;
  await Promise.all(Array.from({ length: environments * (2 + Math.floor(random() * 3)) }, async (_, i) => { await sleep(random() * spread); await one(i % environments); }));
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
