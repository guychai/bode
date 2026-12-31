// A collection goes through when the process gets no more memory from the system: the lists of the collector must have their room beforehand.
'use strict';
const { spawnSync } = require('node:child_process'), fs = require('node:fs'), v8 = require('node:v8');
v8.setFlagsFromString('--expose-gc');
const gc = require('node:vm').runInNewContext('gc');
const some = (n, f) => Array.from({ length: n }, f), one = () => ({ v: 1 });
const count = (l) => { let n = 0; for (const x of l) n += x.v; return n; };
// (Each makes a heap in which the collector meets much at once. What it returns says whether all of that is still there, and needs next to no memory.)
const cases = {
  'an array': () => { const a = some(4e5, one); return () => count(a); },
  'arrays': () => { const a = some(300, () => some(1000, one)); return () => { let n = 0; for (const l of a) n += count(l); return n; }; },
  'a map': () => { const m = new Map(some(2e5, () => [one(), one()])); return () => count(m.keys()) + count(m.values()); },
  'a set': () => { const m = new Set(some(3e5, one)); return () => count(m); },
  'a weak map': () => { const k = some(1e5, one), m = new WeakMap(k.map((x) => [x, one()])); return () => { let n = 0; for (const x of k) n += m.get(x).v; return n; }; },
  'a chain': () => { let l = null; for (let i = 0; i < 3e5; i++) l = { v: 1, next: l }; return () => { let n = 0; for (let x = l; x; x = x.next) n += x.v; return n; }; },
  'a tree': () => { const t = (d) => ({ v: 1, l: d && t(d - 1), r: d && t(d - 1) }), c = (x) => x ? x.v + c(x.l) + c(x.r) : 0, r = t(17); return () => c(r); },
  'functions': () => { const a = some(2e5, () => { const o = one(); return () => o.v; }); return () => { let n = 0; for (const f of a) n += f(); return n; }; },
  'promises': () => { const a = some(2e5, () => Promise.resolve(one())); return () => a.length; },
  'generators': () => { const a = some(5e4, () => { const g = (function* (x, y) { yield 1; yield x.v + y.v; })(one(), one()); g.next(); return g; }); return () => { let n = 0; for (const g of a) n += g.next().value; return n; }; },
  'a stack': () => { const down = (n, o) => n ? down(n - 1, one()) + o.v : (gc(), o.v); down(4000, one()); return () => down(4000, one()); },
  'WeakRefs': () => { const k = some(1e5, one), a = k.map((x) => new WeakRef(x)); return () => { let n = 0; for (const r of a) if (r.deref()) n++; return n + k.length; }; },
  'texts': () => { const a = some(3e5, (_, i) => ({ v: 1, s: 't' + i })); return () => { let n = 0; for (const x of a) n += x.s.length; return n; }; },
};
if (process.argv[2] === undefined) {
  for (const name of Object.keys(cases)) {
    const r = spawnSync(process.execPath, [__filename, name], { encoding: 'utf8' });
    console.log(`${name}:`, r.status === 0 ? r.stdout.trim() : `${r.status ?? r.signal} ${r.stderr.slice(0, 200)}`);
  }
} else {
  const ask = cases[process.argv[2]]();
  // (The reserve is as large as it stays: with BODE_GC=rest there are collections while the program below runs)
  gc(); gc();
  // from now on there is next to nothing more to be had
  const now = Number(/^VmSize:\s*(\d+)/m.exec(fs.readFileSync('/proc/self/status', 'latin1'))[1]) * 1024;
  const r = spawnSync('prlimit', ['--pid', `${process.pid}`, `--as=${now + 1048576}:unlimited`]);
  if (r.status !== 0) throw new Error(`prlimit: ${r.error ?? r.stderr}`);
  gc(); gc();
  const n = ask(); gc(); fs.writeSync(1, `${n}\n`); process.exit();
}
