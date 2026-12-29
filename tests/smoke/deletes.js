'use strict';
// Deleting from objects with many properties leaves gaps (`leave_gap` in src/shape.blood), which nothing may show: the order, every way to go through
// the properties, accessors, symbols, sparse arrays, prototypes and globals. deletes.txt is what Node prints. And it is not quadratic.
const assert = require('node:assert');
const out = []; const log = (...a) => out.push(a.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join(' '));
const mk = (n, p = 'k') => { const o = {}; for (let i = 0; i < n; i++) o[p + i] = i; return o; };
const sum = (o) => { let h = 7; for (const k in o) h = (h * 31 + k.length * 3 + (+o[k] || 0) + k.charCodeAt(k.length - 1)) | 0; return h; };
const all = (o) => [Object.keys(o).length, sum(o), Object.values(o).length, Object.entries(o).slice(-3), JSON.stringify(o).length, Reflect.ownKeys(o).length, Object.getOwnPropertySymbols(o).length,
  Object.keys({ ...o }).length, sum(Object.assign({}, o)), sum(structuredClone(o)), Object.keys(Object.getOwnPropertyDescriptors(o)).length, sum((({ k5, ...r }) => r)(o))];
let seed = 12345; const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
for (const n of [20, 24, 25, 26, 30, 60, 100, 500]) {
  const o = mk(n), m = new Map(Object.entries(o)); const s = Symbol('s'); o[s] = 1;
  for (let step = 0; step < n * 6; step++) {
    const k = 'k' + rnd(n * 2);
    if (rnd(5) < 3) { const a = delete o[k], b = m.delete(k); if (!a) log('no', k); } else { o[k] = step; m.set(k, step); }
    if (step % 7 === 0) { const a = Object.keys(o).join(), b = [...m.keys()].join(); if (a !== b) { log('order', n, step); break; } for (const [q, v] of m) if (o[q] !== v) log('value', n, step, q); }
    if (('k' + (step % n) in o) !== m.has('k' + (step % n))) log('in', n, step);
  }
  log(n, all(o)); for (const k of [...m.keys()]) delete o[k]; log(all(o), o[s]); o.x = 1; o.k3 = 2; log(all(o));
}
{ const o = mk(80); let calls = 0; for (let i = 0; i < 80; i += 3) Object.defineProperty(o, 'a' + i, { get() { calls++; return i; }, set(v) { calls += v; }, enumerable: i % 2 === 0, configurable: true });
  for (let i = 0; i < 80; i += 2) delete o['k' + i]; for (let i = 0; i < 80; i += 6) delete o['a' + i]; o.a3 = 5; log(all(o), calls, o.a9); for (let i = 1; i < 80; i += 2) delete o['k' + i]; log(all(o), calls, o.a9, Object.getOwnPropertyNames(o).length); }
{ const a = []; for (let i = 0; i < 100; i++) a[i * 100000] = i; for (let i = 0; i < 100; i += 2) delete a[i * 100000]; log(a.length, Object.keys(a).slice(0, 5), a.indexOf(51), a.filter(() => true).length); a.length = 3000000; log(Object.keys(a).length, a.pop(), a.length); a.reverse(); log(Object.keys(a).slice(0, 4)); a.name = 'x'; log(Object.keys(a).length, structuredClone(a).name); }
{ const p = mk(60); const c = Object.create(p); const read = (o) => o.k40; let t = 0; for (let i = 0; i < 20000; i++) t += read(c); for (let i = 0; i < 40; i++) delete p['k' + i]; t += read(c); for (let i = 0; i < 20000; i++) t += read(c); delete p.k40; log(t, read(c), 'k40' in c, 'k41' in c); p.k40 = 'back'; log(read(c)); let n = 0; for (const k in c) n++; log(n); }
{ class A {} for (let i = 0; i < 50; i++) A.prototype['m' + i] = function () { return i; }; const o = new A(); let t = 0; for (let j = 0; j < 5000; j++) t += o.m45() + o.m2(); for (let i = 3; i < 45; i++) delete A.prototype['m' + i]; for (let j = 0; j < 5000; j++) t += o.m45() + o.m2(); log(t, Object.keys(A.prototype).join()); }
{ const o = mk(100); const seen = []; for (const k in o) { seen.push(k); if (seen.length < 40) delete o['k' + (seen.length * 2)]; if (seen.length === 5) o.later = 1; } log(seen.length, seen.slice(-3)); }
{ const o = mk(70); for (let i = 0; i < 30; i++) delete o['k' + i]; Object.setPrototypeOf(o, { up: 1 }); log(o.up, all(o)); Object.freeze(o); log(Object.isFrozen(o), Reflect.deleteProperty(Object.freeze(mk(3)), 'k1'), Object.isSealed(o)); }
{ const o = mk(40); for (let i = 0; i < 15; i++) delete o['k' + i]; const e = Object.assign(new Error('x'), o); log(Object.keys(e).length, typeof e.stack); for (let i = 15; i < 30; i++) delete e['k' + i]; Error.captureStackTrace(e); log(Object.keys(e).length, typeof e.stack, e.k39); }
{ const f = Function('a', 'b', 'for (let i = 0; i < 40; i++) arguments["x" + i] = i; for (let i = 0; i < 20; i++) delete arguments["x" + i]; delete arguments[0]; return [Object.keys(arguments).length, arguments[1], a];'); log(f(1, 2)); }
//OLD { for (let i = 0; i < 40; i++) arguments['x' + i] = i; for (let i = 0; i < 20; i++) delete arguments['x' + i]; delete arguments[0]; return [Object.keys(arguments).length, arguments[1], a]; } log(f(1, 2)); }
{ const g = globalThis; for (let i = 0; i < 60; i++) g['zz' + i] = i; let t = 0; for (let j = 0; j < 3000; j++) t += zz50; for (let i = 0; i < 40; i++) delete g['zz' + i]; for (let j = 0; j < 3000; j++) t += zz50; log(t, typeof zz5, Object.keys(g).filter((k) => k.startsWith('zz')).length); }
{ const vm = require('vm'), sb = mk(50); vm.createContext(sb); vm.runInContext('for (let i = 0; i < 30; i++) delete globalThis["k" + i]; var fresh = 1; k49 = 7', sb); log(all(sb)); }
const util = require('util'); { const o = mk(40); for (let i = 0; i < 18; i++) delete o['k' + i]; log(util.inspect(o, { compact: false }).length, util.inspect(o, { showHidden: true }).length, require('querystring').stringify(o)); }
const right = require('node:fs').readFileSync(require('node:path').join(__dirname, 'deletes.txt'), 'utf8');
if (process.argv[2] === '--print') process.stdout.write(out.join('\n') + '\n');
else assert.strictEqual(out.join('\n') + '\n', right);

// with ten times as many it takes some ten times as long, not a hundred
const time = (n) => { let best = Infinity; for (let r = 0; r < 3; r++) { const o = mk(n), from = process.cpuUsage().user; for (const k in o) delete o[k]; best = Math.min(best, process.cpuUsage().user - from); } return best; };
if (!process.env.BODE_GC) { const few = Math.max(time(4000), 500), many = time(40000); assert.ok(many < few * 40, `${few} us and ${many} us`); }
