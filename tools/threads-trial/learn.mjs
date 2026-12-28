// node learn.mjs BODE : which functions of the library ordinary workers compile, as the list in lib/internal/worker/warm.js
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'learn-')), P = 'const { parentPort: p, workerData: d } = require("worker_threads");';
// what nearly every worker does; not what a few do
const workers = {
  'idle.cjs': `${P} p.on("message", () => p.close()); p.postMessage("up");`,
  'echo.cjs': `${P} p.on("message", (m) => { if (m === "end") p.close(); else p.postMessage(m); }); p.postMessage({ a: 1, b: [1, 2], c: new Uint8Array(4) });`,
  'print.cjs': `${P} console.log("x"); setTimeout(() => p.postMessage("up"), 1); process.nextTick(() => {}); setImmediate(() => {});`,
  'module.mjs': 'import { parentPort as p } from "node:worker_threads"; import { join } from "node:path"; await 1; p.postMessage(join("a", "b"));',
  'files.cjs': `${P} const fs = require("fs"), path = require("path"); fs.readFileSync(path.join(__dirname, "idle.cjs"), "utf8"); p.postMessage(Buffer.from("a").toString("hex"));`,
  'exit.cjs': `${P} p.postMessage(1); process.exit(0);`,
};
for (const [name, text] of Object.entries(workers)) writeFileSync(join(dir, name), text);
writeFileSync(join(dir, 'main.mjs'), `import { Worker } from 'node:worker_threads';
const go = (f, o = {}) => new Promise((r) => { const w = new Worker(f, o); w.on('message', (m) => w.postMessage(m === 'end' ? 0 : 'end')); w.on('error', (e) => { console.log('FAILED', f, e); process.exit(1); }); w.on('exit', r); });
await go('1', { eval: true });
for (const f of ${JSON.stringify(Object.keys(workers))}) await go(new URL(f, import.meta.url), { workerData: { a: 1 } });
await go('require("worker_threads").parentPort.postMessage(1)', { eval: true });
{ const w = new Worker('setInterval(() => {}, 1e3)', { eval: true }); await new Promise((r) => w.on('online', r)); await w.terminate(); }
`);
const r = spawnSync(process.argv[2], [join(dir, 'main.mjs')], { encoding: 'utf8', env: { ...process.env, BODE_THREADS: 'template', BODE_TEMPLATE: 'learn', BODE_TEMPLATE_WARM: 'none' } });
rmSync(dir, { recursive: true });
if (r.status !== 0) { console.error(r.stdout, r.stderr); process.exit(1); }
const names = [...new Set([...r.stderr.matchAll(/^learnt (\S+)$/gm)].map((m) => m[1]))].sort();
const file = new URL('../../lib/internal/worker/warm.js', import.meta.url);
writeFileSync(file, readFileSync(file, 'utf8').replace(/^const names = .*;$/m, `const names = '${names.join(' ')}'.split(' ');`));
console.log(names.length, 'functions');
