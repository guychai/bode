import { Worker } from 'node:worker_threads';
import { readFileSync, readdirSync } from 'node:fs';
const [jobs, seconds] = process.argv.slice(2).map(Number), end = Date.now() + seconds * 1000;
const P = 'const {parentPort:p}=require("worker_threads");';
const kinds = [`${P}p.postMessage(1)`, `${P}const a=[];for(let i=0;i<3e4;i++)a.push({i,s:"x"+i});p.postMessage(a.length)`, `for(;;);`, `throw new Error("x")`, `process.exit(5)`, `setInterval(()=>{},1)`,
  `${P}const c=require("crypto");c.pbkdf2("a","b",500,32,"sha256",()=>{});require("fs").readFile("/etc/hostname",()=>{});require("fs").open("/etc/hostname",()=>{});`,
  `const b=[];for(let i=0;i<20;i++)b.push(new ArrayBuffer(1e6));new SharedArrayBuffer(1e5);const f=(x)=>/(a+)b/.test("aaab"+x);for(let i=0;i<3e3;i++)f(i)`,
  `const m=new WebAssembly.Memory({initial:10,maximum:20,shared:true});require("net").createServer().listen(0);setTimeout(()=>process.exit(),5)`];
const want = [0, 0, 1, 1, 5, 1, 0, 0, 0];
let n = 0, bad = 0, k = 0; const online = [];
const mem = () => { const s = readFileSync('/proc/self/status', 'latin1'), g = (r) => +r.exec(s)[1]; return `${n} ended: rss ${g(/VmRSS:\s*(\d+)/) >> 10} MB, address space ${g(/VmSize:\s*(\d+)/) >> 10} MB, mappings ${readFileSync('/proc/self/maps', 'latin1').split('\n').length}, threads ${g(/Threads:\s*(\d+)/)}, descriptors ${readdirSync('/proc/self/fd').length}`; };
const one = () => new Promise((done) => { const i = k++ % kinds.length, w = new Worker(kinds[i], { eval: true }), stop = i === 2 || i === 5; if (stop) setTimeout(() => w.terminate(), k % 40); w.on('error', (e) => { if (i !== 3) console.log('ERROR', i, e.message); }); w.on('exit', (c) => { n++; if (c !== want[i]) { bad++; console.log('CODE', i, c); } done(); }); });
console.log(mem()); let next = Date.now() + seconds * 200;
await Promise.all(Array.from({ length: jobs }, async () => { while (Date.now() < end) { await one(); if (Date.now() > next) { next += seconds * 200; gc(); console.log(mem()); } } }));
gc(); console.log(mem(), 'bad', bad);
