// Arrays that are long and almost empty are gone through by what they have, not by every index: what the methods do is the same as step by step.
'use strict';
const assert = require('assert');

// with the look at each index that an array without gaps gets, this would take ten seconds
{
  const a = [3, 1, 2], from = process.cpuUsage().user;
  a.length = 2e7;
  a[1.9e7] = 7;
  let sum = 0;
  a.forEach((v) => { sum += v; });
  assert.strictEqual(sum, 13);
  assert.ok(!a.includes(9) && a.indexOf(9) === -1 && a.lastIndexOf(9) === -1 && a.every((v) => v < 9) && !a.some((v) => v > 9));
  assert.deepStrictEqual(a.filter((v) => v > 1), [3, 2, 7]);
  assert.strictEqual(a.reduce((x, y) => x + y), 13);
  assert.strictEqual(a.join(''), '3127');
  assert.deepStrictEqual(a.flat(), [3, 1, 2, 7]);
  assert.ok(process.cpuUsage().user - from < 5e6);
}

// the methods as the standard writes them, one index after the other
const rel = (v, n, d) => v === undefined ? d : v < 0 ? Math.max(0, n + v) : Math.min(v, n);
const move = (a, from, to) => { if (from in a) a[to] = a[from]; else delete a[to]; };
const slow = {
  indexOf(a, v, s) { for (let i = rel(s, a.length, 0); i < a.length; i++) if (i in a && a[i] === v) return i; return -1; },
  lastIndexOf(a, v) { for (let i = a.length - 1; i >= 0; i--) if (i in a && a[i] === v) return i; return -1; },
  includes(a, v) { for (let i = 0, n = a.length; i < n; i++) if (Object.is(a[i], v)) return true; return false; },
  forEach(a, f) { for (let i = 0, n = a.length; i < n; i++) if (i in a) f(a[i], i, a); },
  map(a, f) { const r = new Array(a.length); for (let i = 0, n = a.length; i < n; i++) if (i in a) r[i] = f(a[i], i, a); return r; },
  filter(a, f) { const r = []; for (let i = 0, n = a.length; i < n; i++) if (i in a) { const v = a[i]; if (f(v, i, a)) r.push(v); } return r; },
  some(a, f) { for (let i = 0, n = a.length; i < n; i++) if (i in a && f(a[i], i, a)) return true; return false; },
  every(a, f) { for (let i = 0, n = a.length; i < n; i++) if (i in a && !f(a[i], i, a)) return false; return true; },
  reduce(a, f, r) { for (let i = 0, n = a.length; i < n; i++) if (i in a) r = f(r, a[i], i, a); return r; },
  reduceRight(a, f, r) { for (let i = a.length - 1; i >= 0; i--) if (i in a) r = f(r, a[i], i, a); return r; },
  slice(a, s, e) { const r = []; let k = 0; for (let i = rel(s, a.length, 0), n = rel(e, a.length, a.length); i < n; i++, k++) if (i in a) r[k] = a[i]; r.length = k; return r; },
  concat(a, b) { const r = []; let k = 0; for (const x of [a, b]) for (let i = 0, n = x.length; i < n; i++, k++) if (i in x) r[k] = x[i]; r.length = k; return r; },
  reverse(a) { for (let i = 0, j = a.length - 1; i < j; i++, j--) { const p = i in a, q = j in a, x = a[i], y = a[j]; if (q) a[i] = y; else delete a[i]; if (p) a[j] = x; else delete a[j]; } return a; },
  shift(a) { const n = a.length, r = a[0]; for (let i = 1; i < n; i++) move(a, i, i - 1); if (n) { delete a[n - 1]; a.length = n - 1; } return r; },
  unshift(a, ...v) { const n = a.length; for (let i = n - 1; i >= 0; i--) move(a, i, i + v.length); v.forEach((x, i) => { a[i] = x; }); return a.length = n + v.length; },
  splice(a, s, d, ...v) {
    const n = a.length, r = slow.slice(a, s, s + d), m = v.length;
    d = r.length;
    if (m < d) for (let i = s; i < n - d; i++) move(a, i + d, i + m); else if (m > d) for (let i = n - d - 1; i >= s; i--) move(a, i + d, i + m);
    for (let i = n - 1; i >= n - d + m; i--) delete a[i];
    v.forEach((x, i) => { a[s + i] = x; });
    a.length = n - d + m;
    return r;
  },
  copyWithin(a, t, s, e) { const n = a.length, c = Math.min(e - s, n - t); if (s < t) for (let i = c - 1; i >= 0; i--) move(a, s + i, t + i); else for (let i = 0; i < c; i++) move(a, s + i, t + i); return a; },
  join(a, s) { let r = ''; for (let i = 0; i < a.length; i++) r += (i ? s : '') + (a[i] ?? ''); return r; },
  flat(a) { const r = []; for (let i = 0; i < a.length; i++) if (i in a) { if (Array.isArray(a[i])) r.push(...slow.flat(a[i])); else r.push(a[i]); } return r; },
  sort(a) { const n = a.length, r = []; for (let i = 0; i < n; i++) if (i in a) r.push(a[i]); r.sort((x, y) => x - y); for (let i = 0; i < n; i++) if (i < r.length) a[i] = r[i]; else delete a[i]; return a; },
};

let seed = 7;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
// what an array has, without going through its gaps
const look = (x) => Array.isArray(x) ? [x.length, Object.entries(x).map(([k, v]) => [k, Array.isArray(v) ? look(v) : v])] : x;
const kinds = [
  () => { const a = [1, 2, 3]; a.length = 200 + rnd(100); a[a.length - 1 - rnd(9)] = 7; return a; },
  () => { const a = []; a.length = 5000; for (let i = rnd(9); i > 0; i--) a[rnd(5000)] = rnd(9); return a; },
  () => { const a = [, , 1, , , 2, , 3, , , ,]; return a; },
  () => new Array(rnd(40)),
  () => { const a = Array.from({ length: 300 }, (_, i) => i); for (let i = rnd(9); i < 300; i += 1 + rnd(20)) delete a[i]; return a; },
  () => { const a = []; a.length = 3000; for (let i = 0; i < 100; i++) a[rnd(3000)] = i; for (let i = 0; i < 40; i++) delete a[Object.keys(a)[rnd(20)]]; return a; },
  () => { const a = [5, , 4]; a[2500] = 9; a.name = 'x'; a[-1] = 'y'; delete a[0]; return a; },
];
const add = (r, v, i) => `${r},${v}@${i}`.slice(-300);
const uses = {
  indexOf: () => [rnd(10), rnd(300)], lastIndexOf: () => [rnd(10)], includes: () => [rnd(3) ? rnd(10) : undefined], forEach: () => [(v, i) => seen.push(v, i)], map: () => [(v, i) => v + i],
  filter: () => [(v) => v & 1], some: () => [(v) => v === 7], every: () => [(v) => v !== 7], reduce: () => [add, ''], reduceRight: () => [add, ''],
  slice: () => [rnd(5) - 2, rnd(2) ? undefined : 150], concat: () => [kinds[rnd(kinds.length)]()], reverse: () => [], shift: () => [], unshift: () => [8, 9].slice(rnd(2)),
  splice: () => [rnd(3), rnd(9), ...[1, 2, 3].slice(rnd(4))], copyWithin: () => [rnd(9), 5, 100], join: () => [rnd(2) ? '' : '-'], flat: () => [], sort: () => [(x, y) => x - y],
};
let seen = [];
for (let round = 0; round < 60; round++) for (const name in uses) {
  const make = kinds[rnd(kinds.length)], from = seed;
  const a = make();
  seed = from;
  const b = make();
  const args = uses[name]();
  if (name === 'splice' || name === 'copyWithin') { if (a.length < 10) continue; args[2] ??= 10; if (name === 'copyWithin') args[2] = Math.min(args[2], a.length); }
  seen = [];
  const r = look(a[name](...args)), s = seen;
  seen = [];
  assert.deepStrictEqual([r, look(a), s], [look(slow[name](b, ...args)), look(b), seen], `${name} ${JSON.stringify(look(make()))}`);
}

// getters, prototypes with elements, and callbacks that give the array more or take something away
{
  const log = [], a = [1];
  a.length = 1000;
  Object.defineProperty(a, 500, { get() { log.push('get'); a[700] = 'new'; return undefined; }, enumerable: true, configurable: true });
  assert.strictEqual(a.indexOf('new'), 700);
  assert.deepStrictEqual(log, ['get']);
  const b = [1, 2];
  b.length = 1000;
  b[900] = 3;
  const met = [];
  b.forEach((v, i) => { met.push(i); if (i === 1) { b[400] = 4; delete b[900]; b[1200] = 5; } });
  assert.deepStrictEqual(met, [0, 1, 400]);
  class List extends Array {}
  const c = new List(300);
  c[299] = 1;
  List.prototype[200] = 'below';
  assert.strictEqual(c.indexOf('below'), 200);
  assert.strictEqual(c.lastIndexOf('below'), 200);
  assert.deepStrictEqual(c.filter(() => true), List.from(['below', 1]));
  delete List.prototype[200];
  assert.strictEqual(c.indexOf('below'), -1);
  const d = Array.from({ length: 300 }, (_, i) => i);
  delete d[250];
  assert.ok(!(250 in d.slice()) && !(249 in d.slice(1)) && !(250 in d.concat([1])) && !(0 in d.splice(250, 2)));
  d.splice(249, 0, 1); delete d[250];
  Array.prototype[250] = 'low';
  try { assert.deepStrictEqual([d.slice()[250], Object.hasOwn(d.slice(), 250), d.slice(249, 252), Object.hasOwn([].concat(d, 1), 250)], ['low', true, [1, 'low', 252], true]); assert.strictEqual(c.indexOf('low'), 250); assert.strictEqual(new Array(300).reduce((x, y) => x + y), 'low'); } finally { delete Array.prototype[250]; }
}

// a proxy is asked for every index
{
  const log = [];
  const p = new Proxy(new Array(4), { has(t, k) { log.push(k); return k in t; }, deleteProperty(t, k) { log.push(`-${k}`); return delete t[k]; } });
  Array.prototype.forEach.call(p, () => {});
  Array.prototype.reverse.call(p);
  assert.deepStrictEqual(log, ['0', '1', '2', '3', '0', '3', '1', '2']);
}

// what cannot be deleted
{
  const a = [1];
  a.length = 600;
  Object.defineProperty(a, 400, { value: 1, writable: true });
  assert.throws(() => a.shift(), { name: 'TypeError', message: /400/ });
  assert.throws(() => Object.freeze([, 1]).shift(), TypeError);
}

// the end of all indexes, behind which are names
{
  const a = [1];
  a.length = 4294967295;
  a[4294967294] = 2;
  a[4294967295] = 'name';
  assert.strictEqual(a.indexOf(2, 4294967000), 4294967294);
  assert.strictEqual(a.indexOf('name', 4294967000), -1);
  assert.deepStrictEqual(a.slice(4294967290), [, , , , 2]);
  assert.throws(() => a.copyWithin(4294967280, 4294967270).push(1), RangeError);
  assert.strictEqual(a[4294967295], 1);
}

console.log('ok');
