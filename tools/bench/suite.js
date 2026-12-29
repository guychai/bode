// Micro benchmarks for the engine and the hot library paths. `node tools/bench/run.mjs` runs them;
// any single one runs with `./bode tools/bench/suite.js <name prefix>`. Prints one JSON object of
// nanoseconds of CPU time per operation.
'use strict';

const benches = [];
/** `fn(n)` does the operation n times and returns something that depends on the work. */
const bench = (name, fn) => benches.push({ name, fn });

// ---- calls
function empty() {}
function add3(a, b, c) { return a + b + c; }
bench('loop/empty', (n) => { let i = 0; for (; i < n; i++); return i; });
bench('loop/arith', (n) => { let x = 1; for (let i = 0; i < n; i++) x = (x * 31 + i) & 0xffff; return x; });
bench('call/empty', (n) => { for (let i = 0; i < n; i++) empty(); });
bench('call/args', (n) => { let s = 0; for (let i = 0; i < n; i++) s = add3(s, i, 1); return s; });
bench('call/recursive', (n) => {
  const fib = (k) => (k < 2 ? 1 : fib(k - 1) + fib(k - 2));
  let s = 0;
  for (let i = 0; i < n; i += 177) s += fib(10); // 177 calls each
  return s;
});
bench('call/closure', (n) => {
  let count = 0;
  const inc = () => { count++; };
  for (let i = 0; i < n; i++) inc();
  return count;
});
bench('call/native', (n) => { let s = 0; for (let i = 0; i < n; i++) s += Math.abs(-i); return s; });
bench('call/apply', (n) => { let s = 0; for (let i = 0; i < n; i++) s = Reflect.apply(add3, null, [s, i, 1]); return s; });
bench('call/rest-spread', (n) => {
  const f = (...a) => a.length;
  const args = [1, 2, 3];
  let s = 0;
  for (let i = 0; i < n; i++) s += f(...args);
  return s;
});
bench('closure/create', (n) => { let f; for (let i = 0; i < n; i++) f = () => i; return f(); });

// ---- objects
const point = { x: 1, y: 2, z: 3, w: 4 };
class Base { constructor(a) { this.a = a; } value() { return this.a; } get twice() { return this.a * 2; } }
class Derived extends Base { constructor(a) { super(a); this.b = 1; } sum() { return this.value() + this.b; } }
class Secret { #n = 0; bump() { return ++this.#n; } }
bench('prop/get', (n) => { let s = 0; for (let i = 0; i < n; i += 4) s += point.x + point.y + point.z + point.w; return s; });
bench('prop/set', (n) => { const o = { x: 0, y: 0 }; for (let i = 0; i < n; i += 2) { o.x = i; o.y = i; } return o.x; });
bench('prop/many', (n) => {
  const o = {};
  for (let i = 0; i < 40; i++) o['key' + i] = i;
  let s = 0;
  for (let i = 0; i < n; i += 2) s += o.key3 + o.key37;
  return s;
});
bench('prop/computed', (n) => {
  const keys = ['x', 'y', 'z', 'w'];
  let s = 0;
  for (let i = 0; i < n; i++) s += point[keys[i & 3]];
  return s;
});
bench('method/prototype', (n) => { const o = new Derived(1); let s = 0; for (let i = 0; i < n; i++) s += o.value(); return s; });
bench('method/getter', (n) => { const o = new Derived(1); let s = 0; for (let i = 0; i < n; i++) s += o.twice; return s; });
bench('private/field', (n) => { const o = new Secret(); let s = 0; for (let i = 0; i < n; i++) s = o.bump(); return s; });
bench('object/literal', (n) => { let o; for (let i = 0; i < n; i++) o = { a: i, b: 2, c: 'x' }; return o; });
bench('object/new', (n) => { let o; for (let i = 0; i < n; i++) o = new Base(i); return o; });
bench('object/new-derived', (n) => { let o; for (let i = 0; i < n; i++) o = new Derived(i); return o; });
// classes that a factory or a function makes each time it runs, with some objects of each
const anew = (n, size, make) => { let odd = 0; for (let i = 0; i < n; i += size) { const C = make(); for (let j = 0; j < size; j++) if (!(new C(j, 1) instanceof C)) odd++; } return odd; };
bench('class/anew', (n) => anew(n, 500, () => class { constructor(k, d) { this.k = k; this.d = d; } }));
bench('class/anew-derived', (n) => anew(n, 500, () => { class M { constructor(k, d) { this.k = k; this.d = d; } } class N extends M { get twice() { return this.k * 2; } } return class extends N {}; }));
bench('object/spread', (n) => { let o; for (let i = 0; i < n; i++) o = { ...point, x: i }; return o; });
bench('object/destructure', (n) => { let s = 0; for (let i = 0; i < n; i++) { const { x, w } = point; s += x + w; } return s; });
bench('object/keys', (n) => { let s = 0; for (let i = 0; i < n; i++) s += Object.keys(point).length; return s; });
bench('object/for-in', (n) => { let s = 0; for (let i = 0; i < n; i += 4) for (const k in point) s += k.length; return s; });

// ---- arrays
const nums = Array.from({ length: 1000 }, (_, i) => i);
bench('array/index', (n) => { let s = 0; for (let i = 0; i < n; i++) s += nums[i % 1000]; return s; });
bench('array/set', (n) => { const a = nums.slice(); for (let i = 0; i < n; i++) a[i % 1000] = i; return a; });
bench('array/push-pop', (n) => { const a = []; for (let i = 0; i < n; i += 2) a.push(i); while (a.length) a.pop(); return a; });
bench('array/queue', (n) => { const a = nums.slice(0, 100); for (let i = 0; i < n; i++) { a.push(i); a.shift(); } return a; });
bench('array/for-of', (n) => { let s = 0; for (let i = 0; i < n; i += 1000) for (const v of nums) s += v; return s; });
bench('array/forEach', (n) => { let s = 0; for (let i = 0; i < n; i += 1000) nums.forEach((v) => { s += v; }); return s; });
bench('array/map-filter', (n) => { let a; for (let i = 0; i < n; i += 2000) a = nums.map((v) => v + 1).filter((v) => v & 1); return a; });
bench('array/sort', (n) => {
  const src = nums.map((v) => (v * 7919) % 1009);
  let a;
  for (let i = 0; i < n; i += 1000) a = src.slice().sort((x, y) => x - y);
  return a;
});
bench('array/destructure', (n) => { let s = 0; const p = [1, 2]; for (let i = 0; i < n; i++) { const [a, b] = p; s += a + b; } return s; });

// ---- strings
const text = 'The quick brown fox jumps over the lazy dog. '.repeat(20);
bench('string/concat', (n) => { let s = ''; for (let i = 0; i < n; i++) { s += 'ab'; if (s.length > 20000) s = ''; } return s; });
bench('string/template', (n) => { let s; for (let i = 0; i < n; i++) s = `a${i}b`; return s; });
bench('string/slice', (n) => { let s; for (let i = 0; i < n; i++) s = text.slice(i % 800, i % 800 + 12); return s; });
bench('string/compare', (n) => {
  const a = 'some-event-name' + n, b = 'some-event-name' + n;
  let c = 0;
  for (let i = 0; i < n; i++) if (a === b) c++;
  return c;
});
bench('string/charCodeAt', (n) => { let s = 0; for (let i = 0; i < n; i++) s += text.charCodeAt(i % 800); return s; });
bench('string/index', (n) => { let s = 0; for (let i = 0; i < n; i++) if (text[i % 800] === 'o') s++; return s; });
bench('string/split-join', (n) => { let s; for (let i = 0; i < n; i += 180) s = text.split(' ').join('-'); return s; });
bench('string/regexp', (n) => { let c = 0; for (let i = 0; i < n; i++) if (/^(\w+)-(\d+)$/.test('event-' + (i & 1023))) c++; return c; });
bench('string/replace', (n) => { let s; for (let i = 0; i < n; i += 20) s = text.replace(/fox/g, 'cat'); return s; });

// ---- collections, buffers
bench('map/get-set', (n) => { const m = new Map(); for (let i = 0; i < n; i += 2) { m.set(i & 1023, i); m.get(i & 511); } return m; });
bench('map/string-keys', (n) => {
  const keys = nums.slice(0, 64).map((v) => 'key-' + v);
  const m = new Map(keys.map((k) => [k, 1]));
  let s = 0;
  for (let i = 0; i < n; i++) s += m.get(keys[i & 63]);
  return s;
});
bench('set/iterate', (n) => { const m = new Set(nums); let s = 0; for (let i = 0; i < n; i += 1000) for (const v of m) s += v; return s; });
bench('typed/get-set', (n) => { const a = new Uint8Array(1024); for (let i = 0; i < n; i += 2) a[i & 1023] = a[(i + 7) & 1023] + 1; return a; });
bench('buffer/from-string', (n) => { let b; for (let i = 0; i < n; i++) b = Buffer.from('hello'); return b; });
bench('buffer/toString', (n) => { const b = Buffer.from('hello world'); let s; for (let i = 0; i < n; i++) s = b.toString(); return s; });
bench('buffer/alloc', (n) => { let b; for (let i = 0; i < n; i++) b = Buffer.alloc(64); return b; });
bench('buffer/readUInt32', (n) => { const b = Buffer.alloc(64); let s = 0; for (let i = 0; i < n; i++) s += b.readUInt32BE(i & 31); return s; });

// ---- control flow
bench('exception/throw', (n) => { let c = 0; for (let i = 0; i < n; i++) try { throw i; } catch { c++; } return c; });
bench('exception/error', (n) => { let c = 0; for (let i = 0; i < n; i++) try { throw new Error('x'); } catch { c++; } return c; });
bench('exception/try', (n) => { let c = 0; for (let i = 0; i < n; i++) try { c++; } finally { c--; } return c; });
bench('generator/next', (n) => {
  function* count(k) { for (let i = 0; i < k; i++) yield i; }
  let s = 0;
  for (const v of count(n)) s += v;
  return s;
});
bench('async/await', async (n) => { let s = 0; for (let i = 0; i < n; i++) s += await i; return s; });
bench('async/function', async (n) => { const f = async (x) => x; let s = 0; for (let i = 0; i < n; i++) s += await f(i); return s; });
bench('promise/then', async (n) => { let p = Promise.resolve(0); for (let i = 0; i < n; i++) p = p.then((v) => v + 1); return p; });

// ---- Math
for (const [name, step] of [['sin', 0.1], ['cos', 0.1], ['tan', 0.1], ['asin', 1e-9], ['acos', 1e-9], ['atan', 0.01], ['sinh', 1e-6], ['cosh', 1e-6], ['tanh', 1e-6], ['asinh', 0.1], ['acosh', 1.1],
  ['atanh', 1e-9], ['exp', 1e-6], ['expm1', 1e-6], ['log', 0.1], ['log2', 0.1], ['log10', 0.1], ['log1p', 0.1], ['cbrt', 0.1]])
  bench(`math/${name}`, new Function('n', `let s = 0; for (let i = 1; i <= n; i++) s += Math.${name}(i * ${step}); return s;`));
bench('math/sin, large', (n) => { let s = 0; for (let i = 1; i <= n; i++) s += Math.sin(i * 1e12); return s; });
bench('math/atan2', (n) => { let s = 0; for (let i = 1; i <= n; i++) s += Math.atan2(i, 1000.5); return s; });
bench('math/hypot', (n) => { let s = 0; for (let i = 1; i <= n; i++) s += Math.hypot(i, 1000.5); return s; });
bench('math/pow', (n) => { let s = 0; for (let i = 1; i <= n; i++) s += (i * 0.1) ** 1.3; return s; });
bench('math/square', (n) => { let s = 0; for (let i = 1; i <= n; i++) s += (i * 0.1) ** 2; return s; });

// ---- memory
bench('gc/tree', (n) => {
  const make = (d) => (d === 0 ? { l: null, r: null } : { l: make(d - 1), r: make(d - 1) });
  let t;
  for (let i = 0; i < n; i += 2047) t = make(10);
  return t;
});
bench('gc/strings', (n) => { const keep = []; for (let i = 0; i < n; i++) keep[i & 1023] = 'item number ' + i; return keep; });

// ---- library
const EventEmitter = require('events');
const { Readable, Writable, Transform } = require('stream');
bench('events/emit', (n) => {
  const e = new EventEmitter();
  let c = 0;
  e.on('x', (v) => { c += v; });
  for (let i = 0; i < n; i++) e.emit('x', 1);
  return c;
});
bench('events/on-off', (n) => {
  const e = new EventEmitter();
  const f = () => {};
  for (let i = 0; i < n; i++) { e.on('x', f); e.removeListener('x', f); }
  return e;
});
bench('process/nextTick', (n) => new Promise((resolve) => {
  let left = n;
  const f = () => { if (--left <= 0) resolve(left); };
  for (let i = 0; i < n; i++) process.nextTick(f);
}));
bench('timers/setImmediate', (n) => new Promise((resolve) => {
  let left = n;
  const f = () => { if (--left <= 0) resolve(left); else setImmediate(f); };
  setImmediate(f);
}));
const chunk = Buffer.from('some data');
bench('stream/readable-push', (n) => new Promise((resolve) => {
  let i = 0;
  const r = new Readable({ read() { this.push(i++ < n ? chunk : null); } });
  r.on('data', () => {}).on('end', resolve);
}));
bench('stream/writable-write', (n) => new Promise((resolve) => {
  const w = new Writable({ write(c, e, cb) { cb(); } });
  for (let i = 0; i < n; i++) w.write(chunk);
  w.end(resolve);
}));
bench('stream/transform-write', (n) => new Promise((resolve) => {
  const t = new Transform({ transform(c, e, cb) { cb(null, c); } });
  t.on('data', () => {}).on('end', resolve);
  for (let i = 0; i < n; i++) t.write(chunk);
  t.end();
}));
bench('json/round-trip', (n) => {
  const doc = { name: 'x', list: [1, 2, 3], nested: { a: true, b: null, c: 'text' } };
  let o;
  for (let i = 0; i < n; i++) o = JSON.parse(JSON.stringify(doc));
  return o;
});

// ---- measuring
const SAMPLE_US = 12000;
const SAMPLES = 4;
const cpu = () => { const u = process.cpuUsage(); return u.user + u.system; };

async function measure(fn) {
  // find a count that takes long enough to time
  let n = 64;
  let took = 0;
  for (;;) {
    const t = cpu();
    await fn(n);
    took = cpu() - t;
    if (took >= SAMPLE_US / 4 || n > 1e8) break;
    n *= 4;
  }
  // Some do a thousand at once, so there is a least number; and the first rounds may only have been slow because code was made: look again.
  const enough = () => { n = Math.max(4000, Math.round(n * SAMPLE_US / Math.max(took, 1))); };
  enough();
  for (let i = 0; i < 2; i++) {
    const t = cpu();
    await fn(n);
    took = cpu() - t;
    enough();
  }
  let best = Infinity;
  for (let i = 0; i < SAMPLES; i++) {
    const t = cpu();
    await fn(n);
    best = Math.min(best, cpu() - t);
  }
  return best * 1000 / n;
}

(async () => {
  const only = process.argv.slice(2);
  const results = {};
  for (const { name, fn } of benches) {
    if (only.length && !only.some((p) => name.startsWith(p))) continue;
    results[name] = +(await measure(fn)).toFixed(1);
  }
  console.log(JSON.stringify(results));
})();
