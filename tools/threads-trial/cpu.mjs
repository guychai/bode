// cpu.mjs N: processor time for one worker, of everything in the cgroup, so forked workers count
import { Worker } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
const cg = '/sys/fs/cgroup' + readFileSync('/proc/self/cgroup', 'latin1').trim().split('::')[1] + '/cpu.stat';
const used = () => { const s = readFileSync(cg, 'latin1'); return [/user_usec (\d+)/, /system_usec (\d+)/].map((r) => +r.exec(s)[1] / 1e3); };
const code = 'const {parentPort:p}=require("worker_threads");p.on("message",()=>p.close());p.postMessage("up")';
const go = () => new Promise((r) => { const w = new Worker(code, { eval: true }); w.once('message', () => w.postMessage(1)); w.once('exit', r); });
await go(); await go(); const n = +process.argv[2] || 60, a = used(); for (let i = 0; i < n; i++) await go(); await new Promise((r) => setTimeout(r, 50)); const b = used();
console.log('cpu ms a worker: user', ((b[0] - a[0]) / n).toFixed(1), 'system', ((b[1] - a[1]) / n).toFixed(1));
