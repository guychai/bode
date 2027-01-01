// The methods of typed arrays that call back: what they give and ask, and what they do when all that they rely on changes, before they are hot and after
'use strict';
// (of each part its first words and a hash, as the whole is long: with any argument all of it is printed)
const print = (...all) => {
  const text = all.join(' ');
  if (process.argv[2]) return console.log(text);
  console.log(text.slice(0, 40).replace(/\n[^]*/, ''), require('node:crypto').createHash('sha256').update(text).digest('hex').slice(0, 10));
};
const TA = Object.getPrototypeOf(Uint8Array), KINDS = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float16Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array, Buffer, class Own extends Uint8Array {}];
const say = (v) => ArrayBuffer.isView(v) ? `${v.constructor?.name}(${v.length})[${Array.prototype.map.call(v, say)}]` : Object.is(v, -0) ? '-0' : typeof v === 'bigint' ? `${v}n` : typeof v === 'function' ? 'function' : typeof v === 'symbol' ? 'symbol' : String(v);
const tried = (f) => { try { return say(f()); } catch (e) { return `${e.name}: ${e.message}`; } };
const last = {}, show = (name, text) => { if (last[name] !== text) print(name, last[name] = text); };
// (every one has code of its own, which begins cold)
const fresh = (text, ...names) => new Function(...names, `return ${text}`);
const make = (K, list) => K === Buffer ? Buffer.from(list) : K.name.startsWith('Big') ? K.from(list, BigInt) : K.from(list);

const METHODS = {
  forEach: 'let s = ""; a.forEach((x, i, l) => { s += `${x}${i}${l === a}`; }); return s;', map: 'return a.map((x, i) => i & 1 ? x : x + x);', mapIndex: 'return a.map((x, i) => typeof x === "bigint" ? BigInt(i) : i * 1.5);',
  filter: 'return a.filter((x) => x > 3);', none: 'return a.filter(() => false);', truth: 'return a.filter(Boolean);', some: 'return a.some((x) => x == 7);', every: 'return a.every((x) => x < 100);', find: 'return a.find((x) => x > 4);', findNot: 'return a.find((x) => x > 999);',
  findIndex: 'return a.findIndex((x) => x > 4);', findLast: 'return a.findLast((x) => x > 4);', findLastIndex: 'return a.findLastIndex((x) => x == 1);', reduce: 'return a.reduce((p, x) => p + x);', reduceWith: 'return a.reduce((p, x, i, l) => `${p}${x}${i}${l.length}`, "");',
  reduceRight: 'return a.reduceRight((p, x) => p - x);', reduceRightWith: 'return a.reduceRight((p, x, i) => `${p}${x}${i}`, undefined);', sort: 'return a.slice().sort((x, y) => x < y ? 1 : x > y ? -1 : 0);', toSorted: 'return a.toSorted((x, y) => x < y ? -1 : x > y ? 1 : 0);',
  sortLog: 'let s = ""; a.slice().sort((x, y) => { s += `${x}:${y} `; return Number(x) - Number(y); }); return s;', plain: 'return [a.slice().sort(), a.toSorted()].map(String).join("|");', called: 'return [].map.call(a, (x) => x) + Object.getPrototypeOf(Uint8Array.prototype).map.call(a, (x) => x);',
  that: 'return a.map(function (x) { return this.k; }, { k: typeof a[0] === "bigint" ? 5n : 5 });', bound: 'return a.some(function (x) { return x == this; }.bind(7));', native: 'return typeof a[0] === "bigint" ? 0 : a.map(Math.abs);', bare: 'return a.every(function () { return this === undefined && arguments.length === 3; });',
};
for (const K of KINDS) for (const name in METHODS) {
  const f = new Function('a', METHODS[name]), lists = [[7, 3, 1, 9, 2, 6, 5, 8], [4], [], [2, 1], [1, 2, 3], [5, 5, 1, 1, 7, 7, 0, 0, 120, 3, 3]].map((l) => make(K, l)), all = [];
  for (let i = 0; i < 130; i++) { const text = lists.map((a) => tried(() => f(a))).join(' | '); if (!all.includes(text)) all.push(text); }
  print(K.name, name, ...all);
}
// one place for all kinds
for (const name in METHODS) { const f = new Function('a', METHODS[name]), all = []; for (let i = 0; i < 260; i++) { const t = tried(() => f(make(KINDS[i % KINDS.length], [7, 3, 1, 9]))); if (i >= 260 - KINDS.length) all.push(t); } print('all kinds', name, all.join(' ')); }

// what numbers become, and what comparisons may give
for (const K of KINDS) for (const r of ['x * 100.7', '-x', 'NaN', '"12"', 'undefined', 'null', '{ valueOf() { return x + 1; } }', '1n', 'Symbol()', '[]', '2 ** 40 + x']) { const f = fresh(`a.map((x) => (${r.replace('x * 100.7', 'typeof x === "bigint" ? x : x * 100.7')}))`, 'a'); for (let i = 0; i < 60; i++) show(`${K.name} gives ${r}`, tried(() => f(make(K, [1, 2, 3])))); }
for (const r of ['NaN', 'undefined', 'true', '"-1"', '-0', '1e-300', '-Infinity', '1n', 'Symbol()', '{}', '{ valueOf: () => y - x }', 'x % 2 - y % 2', '(x * 7919) % 5 - 2']) for (const m of ['sort', 'toSorted']) { const f = fresh(`a.slice().${m}((x, y) => (${r}))`, 'a'); for (let i = 0; i < 90; i++) show(`${m} by ${r}`, tried(() => f(Int16Array.of(5, 2, 8, 1, 9, 3, 3, 7, 4, 6)))); }
{ const f = fresh('a.sort((x, y) => x - y)', 'a'); for (const n of [2, 3, 7, 100, 1000, 3333]) for (let i = 0; i < 4; i++) { const a = Float64Array.from({ length: n }, (_, k) => (k * 7919 + i) % 1009 / 8), b = f(a); print(b === a, b.every((x, k) => k === 0 || b[k - 1] <= x)); } }
{ const f = fresh('a.toSorted((x, y) => x - y)', 'a'), a = Float64Array.of(3, NaN, -0, 0, NaN, -1, 1); for (let i = 0; i < 90; i++) show('nan', tried(() => f(a))); }

// errors before anything is called, and traces
for (const m of ['forEach', 'map', 'filter', 'some', 'every', 'find', 'findIndex', 'findLast', 'findLastIndex', 'reduce', 'reduceRight', 'sort', 'toSorted']) {
  for (const cb of ['5', 'undefined', '{}', '"x"', '']) { const f = fresh(`a.${m}(${cb})`, 'a'); for (let i = 0; i < 60; i++) for (const n of [0, 3]) show(`${m}(${cb}) of ${n}`, tried(() => f(new Uint8Array(n)))); }
  for (const on of ['[1, 2]', '{}', '5', 'undefined', 'new DataView(new ArrayBuffer(2))']) { const f = fresh(`m.call(${on}, (x) => x)`, 'm'); for (let i = 0; i < 60; i++) show(`${m} of ${on}`, tried(() => f(TA.prototype[m]))); }
  const f = new Function('a', `return a.${m}(function cb(x) { throw new Error('x'); });`);
  for (let i = 0; i < 300; i++) for (const a of [new Uint8Array(3), Buffer.alloc(3)]) { let t; try { f(a); } catch (e) { t = e.stack.split('\n').slice(1, 4).map((l) => l.trim().replace(/\(.*[/\\]/, '(').replace(/\(eval at.*/, '(eval)')).join(' < '); } show(`trace ${m} ${a.constructor.name}`, t); }
}
{ const seen = [], f = new Function('seen', 'return function cb() { seen[0] = cb.caller; return 1; }')(seen); for (let i = 0; i < 200; i++) { new Uint8Array(3).map(f); show('caller', say(seen[0])); } }
{ const deep = (n) => n === 0 ? 0 : new Uint8Array([1, 2]).reduce(() => deep(n - 1)); print('deep', deep(300)); let d = 0; const over = () => { d++; new Uint8Array(2).forEach(over); }; try { over(); } catch (e) { print(e.name, d > 500); } }

// the buffer changes in the middle
const room = () => new ArrayBuffer(8, { maxByteLength: 32 });
const VIEWS = { plain: () => Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8), fixed: () => { const a = new Uint8Array(room(), 0, 8); a.set([1, 2, 3, 4, 5, 6, 7, 8]); return a; }, tracks: () => { const a = new Uint8Array(room()); a.set([1, 2, 3, 4, 5, 6, 7, 8]); return a; }, later: () => { const a = new Uint16Array(room(), 2); a.set([1, 2, 3]); return a; } };
const CHANGES = { detach: 'structuredClone(a.buffer, { transfer: [a.buffer] })', moved: 'a.buffer.transfer()', cut: 'a.buffer.resizable && a.buffer.resize(3)', gone: 'a.buffer.resizable && a.buffer.resize(0)', grow: 'a.buffer.resizable && a.buffer.resize(20)', write: 'a.fill(9)', own: 'a.length2 = 1', hide: 'Object.defineProperty(a, "length", { value: 2, configurable: true })' };
const USES = { forEach: 'a.forEach((x, i) => { said.push(x); if (i === AT) DO; })', map: 'a.map((x, i) => { said.push(x); if (i === AT) DO; return i; })', filter: 'a.filter((x, i) => { said.push(x); if (i === AT) DO; return i & 1; })', some: 'a.some((x, i) => { said.push(x); if (i === AT) DO; })', every: 'a.every((x, i) => { said.push(x); if (i === AT) DO; return true; })',
  find: 'a.find((x, i) => { said.push(x); if (i === AT) DO; })', findIndex: 'a.findIndex((x, i) => { said.push(x); if (i === AT) DO; return x === undefined; })', findLast: 'a.findLast((x, i) => { said.push(x); if (i === AT) DO; })', findLastIndex: 'a.findLastIndex((x, i) => { said.push(x); if (i === AT) DO; })', reduce: 'a.reduce((p, x, i) => { said.push(p, x); if (i === AT) DO; return x; })',
  reduceWith: 'a.reduce((p, x, i) => { said.push(p, x); if (i === AT) DO; return x; }, 0)', reduceRight: 'a.reduceRight((p, x, i) => { said.push(p, x); if (i === AT) DO; return x; })', sort: 'a.sort((x, y) => { said.push(x, y); if (said.length === 2 + 2 * AT) DO; return y - x; })', toSorted: 'a.toSorted((x, y) => { said.push(x, y); if (said.length === 2 + 2 * AT) DO; return y - x; })', converts: 'a.map((x, i) => ({ valueOf() { said.push(i); if (i === AT) DO; return i + 1; } }))' };
for (const u in USES) for (const c in CHANGES) for (const at of ['j < 0 ? 0 : 1', '(j & 15) === 15 ? 2 : -1']) {
  const f = new Function('a', 'said', 'j', `return ${USES[u].replace('AT', `(${at})`).replace('DO', CHANGES[c])};`), all = [];
  for (let j = 0; j < 64; j++) for (const v in VIEWS) { const a = VIEWS[v](), said = [], t = `${v} ${tried(() => f(a, said, j))} ${said.map(say)} ${say(a)}`; if (!all.includes(t)) all.push(t); }
  print(u, c, at.length, all.join('\n  '));
}

// comparisons that throw, sort the same array again, or change what is being sorted
const INSIDE = { throws: 'throw new Error("at " + n)', same: 'a.sort(cmp)', other: 'a.sort((x, y) => y - x)', plain: 'a.sort()', copy: 'said.push(say(a.toSorted(cmp)))', all: '(go = 1, a.reverse())', cut: 'a.buffer.resizable && a.buffer.resize(4)', cutSort: 'a.buffer.resizable && (a.buffer.resize(5), a.sort(cmp))', grow: 'a.buffer.resizable && (a.buffer.resize(12), a.sort(cmp))', gone: '(a.buffer.transfer(), tried(() => a.sort(cmp)))', nan: 'nan = NaN' };
for (const c in INSIDE) for (const m of ['sort', 'toSorted']) for (const at of [1, 4, 11]) {
  const f = new Function('a', 'said', 'hot', 'say', 'tried', `let n = 0, go = 0, nan = 0; const cmp = (x, y) => { n++; if (n === ${at} && hot) ${INSIDE[c]}; return nan || x - y; }; try { const r = a.${m}(cmp); return [r === a, say(r), n].join(); } catch (e) { return e.message; }`), all = [];
  for (let j = 0; j < 130; j++) for (const v of ['plain', 'fixed', 'tracks', 'later']) { const a = VIEWS[v](), said = []; a.reverse(); const t = `${v} ${f(a, said, j === 0 || j > 120, say, tried)} ${said} ${say(a)}`; if (!all.includes(t)) all.push(t); }
  print(c, m, at, all.join('\n  '));
}

// What the methods rely on changes, then is as before: cold, and when all is hot. Each in a realm of its own, since what was changed once is not relied on any more.
const INNER = (HOOK, TEXT, say) => {
  const TA = Object.getPrototypeOf(Uint8Array), out = [], run = (f) => { let v; try { v = f(); } catch (e) { return e; } return v; };
  const shown = (v) => v instanceof Error ? HOOK === 'bigSpecies' ? v.name : `${v.name}: ${v.message}` : HOOK === 'species' ? say(v).replace(/^\w+\(/, '(') : say(v);
  const lengthOf = Object.getOwnPropertyDescriptor(TA.prototype, 'length'), speciesOf = Object.getOwnPropertyDescriptor(TA, Symbol.species), constructorOf = Object.getOwnPropertyDescriptor(Uint8Array.prototype, 'constructor');
  const def = (o, k, d) => Object.defineProperty(o, k, { configurable: true, ...d });
  const HOOKS = {
    length: [() => def(TA.prototype, 'length', { get() { return 2; } }), () => def(TA.prototype, 'length', lengthOf)], nearLength: [() => def(Uint8Array.prototype, 'length', { value: 1 }), () => delete Uint8Array.prototype.length], ownLength: [(a) => def(a, 'length', { value: 2 }), (a) => delete a.length],
    other: [(a) => Object.setPrototypeOf(a, { __proto__: Uint8Array.prototype, get length() { return 1; } }), (a) => Object.setPrototypeOf(a, Uint8Array.prototype)], noProto: [(a) => Object.setPrototypeOf(a, null), (a) => Object.setPrototypeOf(a, Uint8Array.prototype)],
    species: [() => def(TA, Symbol.species, { get: () => Int16Array }), () => def(TA, Symbol.species, speciesOf)], ownSpecies: [() => def(Uint8Array, Symbol.species, { get: () => Float64Array }), () => delete Uint8Array[Symbol.species]], noSpecies: [() => def(TA, Symbol.species, { value: undefined }), () => def(TA, Symbol.species, speciesOf)],
    constructor: [() => { Uint8Array.prototype.constructor = { [Symbol.species]: Uint16Array }; }, () => def(Uint8Array.prototype, 'constructor', constructorOf)], ownConstructor: [(a) => def(a, 'constructor', { get() { return Int32Array; } }), (a) => delete a.constructor],
    badSpecies: [() => def(TA, Symbol.species, { value: 5 }), () => def(TA, Symbol.species, speciesOf)], bigSpecies: [() => def(TA, Symbol.species, { value: BigInt64Array }), () => def(TA, Symbol.species, speciesOf)], shortSpecies: [() => def(TA, Symbol.species, { value: function () { return new Uint8Array(1); } }), () => def(TA, Symbol.species, speciesOf)],
    longSpecies: [() => def(TA, Symbol.species, { value: function (n) { return new Uint8Array(n + 2); } }), () => def(TA, Symbol.species, speciesOf)], index: [() => { Uint8Array.prototype[1] = 77; Object.prototype[9] = 78; }, () => { delete Uint8Array.prototype[1]; delete Object.prototype[9]; }],
    arrays: [() => { Array.prototype.push = () => { throw new Error('push'); }; def(Array.prototype, 0, { set() { throw new Error('set'); }, get() { return 'below'; } }); }, () => { def(Array.prototype, 'push', { value: pushOf, writable: true }); delete Array.prototype[0]; }],
    method: [(a) => { a.map = a.filter = a.sort = a.reduce = a.forEach = a.find = a.toSorted = () => 'own'; }, (a) => { for (const m of ['map', 'filter', 'sort', 'reduce', 'forEach', 'find', 'toSorted']) delete a[m]; }],
  };
  const pushOf = Array.prototype.push;
  const [on, off] = HOOKS[HOOK];
  // (V8 makes Uint8Arrays all the same for a changed species of %TypedArray%, and says something else about one that makes BigInts)
  for (const warm of [1500, 0, 1]) {
    const f = new Function('a', 'm', 'go', `return ${TEXT}`), many = new Function('f', 'a', 'm', 'n', 'let r; for (let i = 0; i < n; i++) r = f(a, m); return r;'), a = Uint8Array.of(4, 2, 7, 1), m = TA.prototype, r = warm ? run(() => many(f, a, m, warm)) : '', t = [0, 0];
    on(a);
    try { for (let i = 0; i < 12; i++) { const v = run(() => i < 6 ? f(a, m) : many(f, a, m, 1)); if (i === 0) t[0] = v; else t[1] = v; } } finally { off(a); }
    out.push(`${HOOK} ${TEXT} ${warm} ${say(r)} ${shown(t[0])} ${shown(t[1])} ${shown(run(() => f(Uint8Array.of(4, 2, 7, 1), m)))}`);
    // and in the callback itself
    if (!/\bm\.|reduce|forEach/.test(TEXT)) {
      const g = new Function('a', 'go', `return ${TEXT.replace(/=> /, '=> { if (go) { go(a); go = undefined; } return ').replace(/\)$/, '; })')}`), a = Uint8Array.of(4, 2, 7, 1);
      for (let i = 0; i < warm; i++) g(a);
      const v = run(() => g(a, on)); off(a);
      out.push(`  inside ${shown(v)} ${shown(run(() => g(Uint8Array.of(4, 2, 7, 1))))}`);
    }
  }
  return out.join('\n');
};
const HOOKED = ['a.map((x) => x + 1)', 'a.filter((x) => x > 2)', 'a.sort((x, y) => x - y)', 'a.toSorted((x, y) => y - x)', 'a.reduce((p, x) => p + x)', 'a.reduceRight((p, x) => p + x, "")', '(() => { let s = ""; a.forEach((x) => { s += x; }); return s; })()', 'a.find((x) => x > 3)', 'a.findLastIndex((x) => x < 3)', 'm.map.call(a, (x) => x * 2)', 'm.filter.call(a, (x) => x > 2)', 'm.every.call(a, (x) => x > 0)'];
// (what changes a single object comes first: a property of a prototype that was changed once is not relied on any more, in later contexts neither)
const names = ['ownLength', 'other', 'noProto', 'ownConstructor', 'method', 'species', 'ownSpecies', 'constructor', 'noSpecies', 'badSpecies', 'bigSpecies', 'shortSpecies', 'longSpecies', 'index', 'arrays', 'nearLength', 'length'];
for (const h of names) for (const text of HOOKED) print(require('node:vm').runInNewContext(`(${INNER})`)(h, text, say));
