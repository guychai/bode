// ns a call for built-in functions that do next to nothing, from machine code; least of several rounds.
const m = new Map([[1, 2]]), o = { a: 1 }, d = new Date(0), s = 'some text', sy = Symbol('x'), e = [], big = 5n, re = /x/, ws = new WeakMap(), wk = {}, u = new Uint8Array(4), pr = Promise.resolve(1);
const T = {
  'empty loop': (n) => { let x = 0; for (let i = 0; i < n; i++) x += i & 1; return x; },
  'Math.max(3)': (n) => { let x = 0; for (let i = 0; i < n; i++) x += Math.max(i, 1, 2); return x; },
  'Math.hypot': (n) => { let x = 0; for (let i = 0; i < n; i++) x += Math.hypot(3, 4); return x; },
  'Math.clz32': (n) => { let x = 0; for (let i = 0; i < n; i++) x += Math.clz32(i); return x; },
  'Object.is': (n) => { let x = 0; for (let i = 0; i < n; i++) x += Object.is(i, 1) ? 1 : 0; return x; },
  'Object.isFrozen': (n) => { let x = 0; for (let i = 0; i < n; i++) x += Object.isFrozen(o) ? 1 : 0; return x; },
  'Object.isExtensible': (n) => { let x = 0; for (let i = 0; i < n; i++) x += Object.isExtensible(o) ? 1 : 0; return x; },
  'Object.getPrototypeOf': (n) => { let x = 0; for (let i = 0; i < n; i++) x += Object.getPrototypeOf(o) ? 1 : 0; return x; },
  'Object.hasOwn': (n) => { let x = 0; for (let i = 0; i < n; i++) x += Object.hasOwn(o, 'a') ? 1 : 0; return x; },
  'propertyIsEnumerable': (n) => { let x = 0; for (let i = 0; i < n; i++) x += o.propertyIsEnumerable('a') ? 1 : 0; return x; },
  'isPrototypeOf': (n) => { let x = 0; for (let i = 0; i < n; i++) x += Object.prototype.isPrototypeOf(o) ? 1 : 0; return x; },
  'Number.isSafeInteger': (n) => { let x = 0; for (let i = 0; i < n; i++) x += Number.isSafeInteger(i) ? 1 : 0; return x; },
  'isFinite': (n) => { let x = 0; for (let i = 0; i < n; i++) x += isFinite(i) ? 1 : 0; return x; },
  'Date.getTime': (n) => { let x = 0; for (let i = 0; i < n; i++) x += d.getTime(); return x; },
  'Date.now': (n) => { let x = 0; for (let i = 0; i < n; i++) x += Date.now(); return x; },
  'symbol.description': (n) => { let x = 0; for (let i = 0; i < n; i++) x += sy.description.length; return x; },
  'Symbol.for': (n) => { let x = 0; for (let i = 0; i < n; i++) x += Symbol.for('q') ? 1 : 0; return x; },
  'ArrayBuffer.isView': (n) => { let x = 0; for (let i = 0; i < n; i++) x += ArrayBuffer.isView(u) ? 1 : 0; return x; },
  'Reflect.has': (n) => { let x = 0; for (let i = 0; i < n; i++) x += Reflect.has(o, 'a') ? 1 : 0; return x; },
  'Reflect.getPrototypeOf': (n) => { let x = 0; for (let i = 0; i < n; i++) x += Reflect.getPrototypeOf(o) ? 1 : 0; return x; },
  'WeakMap.has': (n) => { let x = 0; for (let i = 0; i < n; i++) x += ws.has(wk) ? 1 : 0; return x; },
  'Array.at': (n) => { let x = 0; const l = [1, 2]; for (let i = 0; i < n; i++) x += l.at(-1); return x; },
  'empty.reverse': (n) => { let x = 0; for (let i = 0; i < n; i++) x += e.reverse().length; return x; },
  'localeCompare ==': (n) => { let x = 0; for (let i = 0; i < n; i++) x += s.localeCompare(s); return x; },
  'isWellFormed': (n) => { let x = 0; for (let i = 0; i < n; i++) x += s.isWellFormed() ? 1 : 0; return x; },
  'repeat one': (n) => { let x = 0; for (let i = 0; i < n; i++) x += 'ab'.repeat(1).length; return x; },
  'repeat none': (n) => { let x = 0; for (let i = 0; i < n; i++) x += ' '.repeat(0).length; return x; },
  'repeat 80': (n) => { let x = 0; for (let i = 0; i < n; i++) x += '-'.repeat(80).length; return x; },
  'repeat 7': (n) => { let x = 0; for (let i = 0; i < n; i++) x += ' '.repeat(7).length; return x; },
  'padStart 8': (n) => { let x = 0; for (let i = 0; i < n; i++) x += '123'.padStart(8, '-').length; return x; },
  'JSON.stringify(1)': (n) => { let x = 0; for (let i = 0; i < n; i++) x += JSON.stringify(1).length; return x; },
  'performance.now': (n) => { let x = 0; for (let i = 0; i < n; i++) x += performance.now(); return x; },
  'Array()': (n) => { let x = 0; for (let i = 0; i < n; i++) x += Array(3).length; return x; },
  'new Date(0)': (n) => { let x = 0; for (let i = 0; i < n; i++) x += new Date(0) ? 1 : 0; return x; },
  'Error.captureStack..': (n) => { let x = 0; for (let i = 0; i < n; i++) x += Error.isError(o) ? 1 : 0; return x; },
};
const only = process.argv[2];
if (process.argv[3]) { const f = T[only], end = Date.now() + 1500; while (Date.now() < end) f(200000); process.exit(); } for (const k in T) { if (only && !k.includes(only)) continue; const f = T[k]; let n = 1000, best = Infinity; f(20000);
  for (;;) { const t = process.hrtime.bigint(); f(n); if (Number(process.hrtime.bigint() - t) > 8e6) break; n *= 2; }
  for (let r = 0; r < 7; r++) { const t = process.hrtime.bigint(); f(n); best = Math.min(best, Number(process.hrtime.bigint() - t) / n); }
  console.log(k, best.toFixed(1)); }
