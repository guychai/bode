// node tools/gen_warm.mjs [BODE] : writes lib/internal/worker/warm.js, the functions of the library that ordinary worker threads call.
// After larger changes in what a thread does when it starts; `node tools/gen_lib.mjs` and a build have to follow.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const file = new URL('../lib/internal/worker/warm.js', import.meta.url), dir = mkdtempSync(join(tmpdir(), 'warm-'));
const P = 'const { parentPort: p, workerData: d } = require("worker_threads");';
// What nearly every worker does; not what a few do.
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
await Promise.all([go('1', { eval: true }), go('1', { eval: true })]);
for (const f of ${JSON.stringify(Object.keys(workers))}) await go(new URL(f, import.meta.url), { workerData: { a: 1 } });
await go('require("worker_threads").parentPort.postMessage(1)', { eval: true });
{ const w = new Worker('setInterval(() => {}, 1e3)', { eval: true }); await new Promise((r) => w.on('online', r)); await w.terminate(); }
`);
const text = readFileSync(file, 'utf8'), from = text.indexOf('module.exports');
const write = (lists) => writeFileSync(file, `${text.slice(0, from)}module.exports = [\n${lists.map((l) => `  '${l}',\n`).join('')}];\n`);
write([]); // so that all of them are missed
const r = spawnSync(resolve(process.argv[2] ?? 'bode'), [join(dir, 'main.mjs')], { encoding: 'utf8', env: { PATH: process.env.PATH, BODE_THREADS: '1', BODE_TEMPLATE: 'learn', BODE_DEV_LIB: resolve('lib') } });
rmSync(dir, { recursive: true });
if (r.status !== 0) { writeFileSync(file, text); console.error(r.stdout, r.stderr); process.exit(1); }
const modules = new Map();
for (const [, module, name] of r.stderr.matchAll(/^learnt node:(\S+) (\S+)$/gm)) modules.set(module, (modules.get(module) ?? new Set()).add(name));
write([...modules].sort().map(([module, names]) => `${module} ${[...names].sort().join(' ')}`));
console.log([...modules.values()].reduce((n, s) => n + s.size, 0), 'functions of', modules.size, 'modules');
