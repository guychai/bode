// measure.mjs start|ping|big|mem N|cpu N
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { readFileSync, readdirSync } from 'node:fs';
const what = isMainThread ? process.argv[2] : workerData?.what, n = Number(process.argv[3] ?? 1);
const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
const once = (w, e) => new Promise((r) => w.once(e, r));
const make = (what) => new Worker(new URL(import.meta.url), { workerData: { what } });
const kb = (pid) => { try { const s = readFileSync(`/proc/${pid}/smaps_rollup`, 'latin1'); return +/^Pss:\s*(\d+)/m.exec(s)[1]; } catch { return 0; } };
const all = () => { const me = readFileSync('/proc/self/cgroup', 'latin1'); let t = 0, c = 0; for (const p of readdirSync('/proc')) if (/^\d+$/.test(p)) { try { if (readFileSync(`/proc/${p}/cgroup`, 'latin1') === me && /bode|node/.test(readFileSync(`/proc/${p}/comm`, 'latin1'))) { t += kb(p); c++; } } catch {} } return [t, c]; };
if (!isMainThread) {
  if (what === 'echo') parentPort.on('message', (m) => { if (m === 'end') parentPort.close(); else parentPort.postMessage(m); });
  else if (what === 'idle') { parentPort.on('message', () => parentPort.close()); parentPort.postMessage('up'); }
  else if (['cpu', 'alloc', 'code', 'large'].includes(what)) {
    const t = performance.now(); let x = 0;
    if (what === 'cpu') for (let i = 0; i < 3e8; i++) x = (x * 31 + i) | 0;
    else if (what === 'code') for (let k = 0; k < 400; k++) { const f = new Function('a', `let s = ${k}; for (let i = 0; i < 2000; i++) s = (s * 3 + a + i) | 0; return s;`); for (let i = 0; i < 20; i++) x ^= f(i); x += /(a+)(b|c)*d${k}/.test('aaabbccd') ? 1 : 0; }
    else if (what === 'large') for (let k = 0; k < 1500; k++) { const b = new Uint8Array(3e6); for (let i = 0; i < b.length; i += 4096) b[i] = 1; x += b[4096]; }
    else for (let k = 0; k < 40; k++) { const a = []; for (let i = 0; i < 50000; i++) a.push({ i, s: `a${i}`, l: [i] }); x += a.filter((o) => o.i & 1).map((o) => ({ ...o, z: 1 })).length; }
    parentPort.postMessage(Math.round(performance.now() - t));
  }
} else if (what === 'start') {
  const t = []; for (let i = 0; i < 60; i++) { const s = performance.now(); const w = make('none'); await once(w, 'online'); const o = performance.now() - s; await once(w, 'exit'); t.push([o, performance.now() - s]); }
  console.log('start to online', med(t.map((x) => x[0])).toFixed(1), 'to exit', med(t.map((x) => x[1])).toFixed(1), 'ms; first', t[0][0].toFixed(1));
} else if (what === 'ping' || what === 'big') {
  const w = make('echo'); await once(w, 'online'); const v = what === 'ping' ? { a: 1 } : new Uint8Array(1 << 20), t = [];
  for (let i = 0; i < (what === 'ping' ? 5000 : 300); i++) { const s = performance.now(); w.postMessage(v); await once(w, 'message'); t.push(performance.now() - s); }
  console.log(what, 'round trip', (med(t) * 1000).toFixed(0), 'us'); w.postMessage('end');
} else if (what === 'mem') {
  const [before] = all(); const ws = Array.from({ length: n }, () => make('idle')); await Promise.all(ws.map((w) => once(w, 'message'))); await new Promise((r) => setTimeout(r, 300));
  const [after, c] = all(); console.log(n, 'workers', ((after - before) / n / 1024).toFixed(1), 'MB each, total', (after / 1024).toFixed(0), 'MB,', c, 'processes'); for (const w of ws) w.postMessage('');
} else {
  const s = performance.now(), ws = Array.from({ length: n }, () => make(what)); const r = await Promise.all(ws.map((w) => once(w, 'message'))); console.log(what, n, 'at once: each', med(r), 'ms, all', Math.round(performance.now() - s), 'ms');
}
