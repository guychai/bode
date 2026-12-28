// files.mjs : start of workers with an empty file, with require, a module, a module with an import, and eval. The files lie beside it: empty.cjs req.cjs empty.mjs imp.mjs
import { Worker } from 'node:worker_threads';
const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
for (const f of ['empty.cjs', 'req.cjs', 'empty.mjs', 'imp.mjs', 'eval']) { const o = [], e = []; for (let i = 0; i < 25; i++) { const t = performance.now(); const w = f === 'eval' ? new Worker('0', { eval: true }) : new Worker(new URL(f, import.meta.url)); w.once('online', () => o.push(performance.now() - t)); await new Promise((r) => w.once('exit', r)); e.push(performance.now() - t); } console.log(f.padEnd(10), 'online', med(o).toFixed(1), 'exit', med(e).toFixed(1), 'best', o[0].toFixed(1), e[0].toFixed(1)); }
