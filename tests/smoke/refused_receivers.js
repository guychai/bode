// What built-in functions say of a wrong receiver or argument. The expected texts, in refused_receivers.txt, are those of Node:
// `node tests/smoke/refused_receivers.js --write` writes them.
'use strict';
const fs = require('fs'), file = __filename.replace(/js$/, 'txt'), lines = [];
const note = (...a) => lines.push(a.map(String).join(' ').replaceAll('\n', '\\n'));
const t = (n, f) => { try { note(n, '=>', f()); } catch (e) { note(n, `${e.name}: ${e.message}`); } };
{
for (const v of [undefined, 5, {}, [], 'x', new Float32Array(1), new Uint8ClampedArray(1), null, Symbol('q'), 1n, () => 1]) t('load', () => Atomics.load(v, 0));
for (const v of [new Uint8Array(4), new Float32Array(1), {}, 5]) { t('wait', () => Atomics.wait(v, 0, 0)); t('notify', () => Atomics.notify(v, 0)); }
for (const v of [new Int32Array(4)]) { t('wait', () => Atomics.wait(v, 0, 0)); }
t('rawJSON', () => JSON.rawJSON('')); t('rawJSON', () => JSON.rawJSON(' 1')); t('rawJSON', () => JSON.rawJSON('1 ')); t('rawJSON', () => JSON.rawJSON('{}')); t('rawJSON', () => JSON.rawJSON('[1]')); t('rawJSON', () => JSON.rawJSON('undefined')); t('rawJSON', () => JSON.rawJSON('1,2')); t('rawJSON', () => JSON.rawJSON(undefined)); t('rawJSON', () => JSON.rawJSON('\n1')); t('rawJSON', () => JSON.rawJSON('"a')); t('rawJSON', () => JSON.rawJSON('tru'));
for (const n of ['toISOString', 'toJSON', 'getTime', 'valueOf', 'getYear', 'setYear', 'setTime', 'getTimezoneOffset', 'getDate', 'getUTCHours', 'setHours', 'toString', 'toDateString', 'toTimeString', 'toUTCString', 'toLocaleString', 'toLocaleDateString', 'toLocaleTimeString', 'toTemporalInstant']) t(n, () => Date.prototype[n].call({}));
t('toPrim', () => Date.prototype[Symbol.toPrimitive].call(1, 'number')); t('toPrim', () => Date.prototype[Symbol.toPrimitive].call({}, 'x')); t('toPrim', () => new Date()[Symbol.toPrimitive]({}));
for (const k of ['exec', 'test', 'toString', 'compile', Symbol.match, Symbol.matchAll, Symbol.replace, Symbol.search, Symbol.split]) { t(String(k), () => RegExp.prototype[k].call(5, 'a')); t(String(k), () => RegExp.prototype[k].call({}, 'a')); }
for (const k of ['flags', 'global', 'source', 'hasIndices', 'dotAll', 'unicodeSets']) { const g = Object.getOwnPropertyDescriptor(RegExp.prototype, k).get; t(k, () => g.call(5)); t(k, () => g.call({})); t(k, () => g.call(undefined)); }
for (const k of ['buffer', 'byteLength', 'byteOffset']) t(k, () => Object.getOwnPropertyDescriptor(DataView.prototype, k).get.call({}));
t('dv', () => DataView.prototype.getInt8.call({}, 0)); t('dv', () => DataView.prototype.setFloat16.call(3, 0));
for (const k of ['anchor', 'big', 'blink', 'bold', 'fixed', 'fontcolor', 'fontsize', 'italics', 'link', 'small', 'strike', 'sub', 'sup', 'trimLeft', 'trimRight', 'trimStart', 'substr', 'at', 'toWellFormed']) t(k, () => String.prototype[k].call(null));
for (const k of ['toString', 'valueOf']) { t('Boolean ' + k, () => Boolean.prototype[k].call(1)); t('Symbol ' + k, () => Symbol.prototype[k].call(1)); t('String', () => String.prototype[k].call(1)); t('Number', () => Number.prototype[k].call('a')); t('BigInt', () => BigInt.prototype[k].call(1)); }
t('Symbol d', () => Object.getOwnPropertyDescriptor(Symbol.prototype, 'description').get.call(1)); t('Symbol p', () => Symbol.prototype[Symbol.toPrimitive].call(1));
for (const k of ['toString']) { t('radix', () => (5).toString(1)); t('radix', () => 5n.toString(99)); }
for (const f of ['take', 'drop']) for (const v of [NaN, undefined, {}, -1, 2 ** 60, 'x', Symbol('s')]) t(f, () => [].values()[f](v));
for (const f of ['map', 'filter', 'flatMap', 'forEach', 'some', 'every', 'find', 'reduce', 'chunks', 'windows', 'includes', 'join']) { if (!Iterator.prototype[f]) { 0; continue; } for (const v of [undefined, 1, {}, 'x', null]) t(f, () => [].values()[f](v)); t(f + ' this', () => Iterator.prototype[f].call(5, () => 1)); }
t('reduce', () => [].values().reduce(() => 1));
t('from', () => Iterator.from(5)); t('from', () => Iterator.from()); t('from', () => Iterator.from({ [Symbol.iterator]: 5 })); t('from', () => Iterator.from({ [Symbol.iterator]: () => 5 }));
t('concat', () => Iterator.concat(5)); t('concat', () => Iterator.concat({})); t('concat', () => Iterator.concat({ [Symbol.iterator]: 5 }));
t('flat', () => [1].values().flatMap(() => 5).next()); t('flat', () => [1].values().flatMap(() => 'abc').next()); t('flat', () => [1].values().flatMap(() => ({ [Symbol.iterator]: 3 })).next()); t('flat', () => [1].values().flatMap(() => ({ [Symbol.iterator]() { return 3 } })).next());
}
{
const proto = (x) => Object.getPrototypeOf(x);
for (const [n, p] of [['array', proto([].values())], ['string', proto(''[Symbol.iterator]())], ['map', proto(new Map().keys())], ['set', proto(new Set().keys())], ['rx', proto('a'.matchAll(/a/g))], ['helper', proto([].values().map(x => x))], ['gen', proto(proto((function* () { })()))], ['wrap', proto(Iterator.from({ next() { } }))]]) for (const v of [undefined, 5, {}, [].values(), new Set().keys(), 'a'.matchAll(/a/g)]) { t(n + '.next', () => p.next.call(v)); if (p.return) t(n + '.return', () => p.return.call(v)); }
t('fsz', () => Object.freeze(new Uint8Array(1))); t('fsz', () => Object.seal(new Uint8Array(1))); const px = new Proxy({}, { preventExtensions() { return false; } }); t('freeze', () => Object.freeze(px)); t('seal', () => Object.seal(px)); t('pe', () => Object.preventExtensions(px));
t('dg', () => ({}).__defineGetter__('a', 1)); t('ds', () => ({}).__defineSetter__('a', 1)); t('sp', () => Reflect.setPrototypeOf({}, 5)); t('sp', () => Object.setPrototypeOf({}, 5)); t('cr', () => Object.create(5));
t('cap', () => Error.captureStackTrace(5)); t('cap', () => Error.captureStackTrace()); t('cap', () => Error.captureStackTrace(new Proxy({}, {}))); t('cap', () => Error.captureStackTrace(Object.freeze({})));
t('fe', () => Object.fromEntries()); t('fe', () => Object.fromEntries(null)); t('fe', () => Object.fromEntries(5)); t('fe', () => Object.fromEntries([5])); t('fe', () => Object.fromEntries({})); t('fe', () => Object.fromEntries(['ab'])); t('mp', () => new Map([5])); t('mp', () => new Map(5));
t('fm', () => [1].flatMap()); t('fm', () => [1].flatMap({})); t('fm', () => [1].flatMap(1)); t('fm', () => [1].map({})); t('fm', () => [1].map(1));
t('ta', () => Uint8Array.from([1], 5)); t('ta', () => Uint8Array.from([1], {})); t('ta', () => Uint8Array.from([1], null)); t('af', () => Array.from([1], 5)); t('af', () => Array.from([1], {}));
for (const v of [5, {}, null, 'x', [], Symbol('d')]) Array.fromAsync([1], v).catch(e => note('fa', e.name, e.message));
t('ia', () => new Uint8Array({ valueOf() { return -1 } })); t('ia', () => new Uint8Array(-1)); t('ia', () => new Uint8Array(1e20)); t('ia', () => new Uint8Array(new ArrayBuffer(4), -1)); t('ia', () => new Uint8Array(new ArrayBuffer(4), {}, 1e20)); t('ia', () => new Uint16Array(new ArrayBuffer(4), 1)); t('ia', () => new Uint16Array(new ArrayBuffer(3)));
t('dv', () => new DataView(new ArrayBuffer(4), -1)); t('dv', () => new DataView(new ArrayBuffer(4), 9)); t('dv', () => new DataView(new ArrayBuffer(4), { valueOf: () => -5 })); t('dv', () => new DataView(new ArrayBuffer(4), 1, 9)); t('dv', () => new DataView(new ArrayBuffer(4), 1, -9)); t('dv', () => new DataView(5));
t('with', () => [1].with({ valueOf: () => 7 }, 1)); t('with', () => [1].with(7, 1)); t('with', () => new Uint8Array(1).with({ valueOf: () => 7 }, 1)); t('with', () => new Uint8Array(1).with(7, 1)); t('with', () => [].with(undefined, 1)); t('with', () => [1].with('7', 1));
t('asi', () => BigInt.asIntN(-1, 1n)); t('asi', () => BigInt.asUintN(2 ** 60, 1n)); t('esc', () => RegExp.escape(5)); t('fl', () => new RegExp('a', 'gg')); t('fl', () => new RegExp('a', 'x')); t('fl', () => new RegExp('a', {})); t('fl', () => /a/.compile('a', 'zz')); t('fl', () => new RegExp('a', '\n'));
for (const n of ['union', 'intersection', 'isSubsetOf']) { t(n, () => new Set()[n](5)); t(n, () => new Set()[n]()); t(n, () => new Set()[n]({})); t(n, () => new Set()[n]({ size: 'a' })); t(n, () => new Set()[n]({ size: -1 })); t(n, () => new Set()[n]({ size: 1 })); t(n, () => new Set()[n]({ size: 1, has() { } })); t(n, () => new Set()[n]({ size: 1, has() { }, keys() { return 5 } })); }
t('goi', () => new Map().getOrInsertComputed(1, 5)); t('goi', () => new WeakMap().getOrInsertComputed(1, 5)); t('goi', () => new WeakMap().getOrInsertComputed(1, () => 1)); t('goi', () => new WeakMap().getOrInsert(1, 1));
for (const [C, p] of [[Set, ['entries', 'keys', 'values', 'forEach']], [Map, ['entries', 'keys', 'values', 'forEach']]]) for (const k of p) t(C.name + k, () => C.prototype[k].call({}));
for (const k of ['toHex', 'toBase64', 'setFromHex', 'setFromBase64']) { t(k, () => Uint8Array.prototype[k].call(new Int8Array(1), '')); t(k, () => Uint8Array.prototype[k].call(5, '')); }
t('res', () => new ArrayBuffer(1, { maxByteLength: 4 }).resize(-1)); t('res', () => new ArrayBuffer(1, { maxByteLength: 4 }).resize(5)); t('res', () => new ArrayBuffer(1).resize(5)); t('tr', () => new ArrayBuffer(1).transfer(-1)); t('tr', () => new ArrayBuffer(1, { maxByteLength: 4 }).transfer(9)); t('tr', () => new ArrayBuffer(1).transfer(2 ** 45)); t('ab', () => new ArrayBuffer(-1)); t('ab', () => new ArrayBuffer(2 ** 45)); t('ab', () => new ArrayBuffer(1, { maxByteLength: 2 ** 45 })); t('ab', () => new ArrayBuffer(1, { maxByteLength: 0 })); t('ab', () => new ArrayBuffer(1, { maxByteLength: -1 })); t('sab', () => new SharedArrayBuffer(1, { maxByteLength: -1 })); t('sab', () => new SharedArrayBuffer(1, { maxByteLength: 4 }).grow(-1)); t('sab', () => new SharedArrayBuffer(1).grow(2));
class SA extends SharedArrayBuffer { static get [Symbol.species]() { return function () { return sa; } } } const sa = new SA(4); t('sp', () => sa.slice());
const db = new ArrayBuffer(8); const dt = new Uint8Array(db); structuredClone(db, { transfer: [db] }); for (const k of ['fill', 'copyWithin', 'map', 'slice', 'set', 'subarray', 'at', 'values', 'sort', 'with', 'join', 'toReversed']) t(k, () => dt[k](1, 2)); t('next', () => { const x = new Uint8Array(new ArrayBuffer(4)); const i = x.values(); i.next(); structuredClone(x.buffer, { transfer: [x.buffer] }); return i.next(); });
const rb = new ArrayBuffer(8, { maxByteLength: 8 }); const rt = new Uint8Array(rb, 4, 4); rb.resize(2); for (const k of ['fill', 'copyWithin', 'map', 'slice', 'set', 'subarray', 'at', 'values', 'sort', 'with', 'join', 'toReversed']) t('oob ' + k, () => rt[k](1, 2)); t('oob dv', () => { const b = new ArrayBuffer(8, { maxByteLength: 8 }), d = new DataView(b, 4, 4); b.resize(2); return d.getInt8(0); }); t('det dv', () => { const b = new ArrayBuffer(8), d = new DataView(b, 4, 4); b.transfer(); return d.getInt8(0); }); t('det dv', () => { const b = new ArrayBuffer(8), d = new DataView(b, 4, 4); b.transfer(); return d.byteLength; }); t('oob dv', () => { const b = new ArrayBuffer(8, { maxByteLength: 8 }), d = new DataView(b, 4, 4); b.resize(2); return d.byteLength; }); t('oob dv', () => { const b = new ArrayBuffer(8, { maxByteLength: 8 }), d = new DataView(b, 4, 4); b.resize(2); return d.byteOffset; }); t('at', () => Atomics.load(dt, 0)); t('at', () => Atomics.load(rt, 0)); t('at', () => Atomics.store(rt, 0, 0));
const S = DisposableStack, A = AsyncDisposableStack;
for (const k of ['use', 'adopt', 'defer', 'move', 'dispose']) { t(k, () => S.prototype[k].call({}, 1)); t(k, () => S.prototype[k].call(undefined, 1)); if (k !== 'dispose') t('a' + k, () => A.prototype[k].call({}, 1)); }
t('disposed', () => Object.getOwnPropertyDescriptor(S.prototype, 'disposed').get.call({})); t('disposed', () => Object.getOwnPropertyDescriptor(A.prototype, 'disposed').get.call(5)); for (const v of [{}, undefined, new S]) A.prototype.disposeAsync.call(v).catch(e => note('da', e.name, e.message));
for (const v of [5, {}, [], 'x', undefined, Symbol('k')]) { t('defer', () => new S().defer(v)); t('adopt', () => new A().adopt(1, v)); t('use', () => new S().use(v)); t('ause', () => new A().use(v)); } t('use', () => new S().use({ [Symbol.dispose]: 5 })); t('use', () => new A().use({ [Symbol.asyncDispose]: 5 })); t('use', () => new A().use({ [Symbol.dispose]: 5 }));
const ds = new S; ds.dispose(); const da = new A; da.disposeAsync(); for (const k of ['use', 'adopt', 'defer', 'move']) { t(k, () => ds[k](1)); t(k, () => da[k](1)); }
t('new', () => S()); t('new', () => A());
}
{
const bad = (k) => ({ [k]: 5 });
t('replace', () => 'abc'.replace(bad(Symbol.replace), 'x')); t('match', () => 'abc'.match(bad(Symbol.match))); t('search', () => 'abc'.search(bad(Symbol.search))); t('split', () => 'abc'.split(bad(Symbol.split))); t('matchAll', () => 'abc'.matchAll(bad(Symbol.matchAll)));
t('spread', () => [...bad(Symbol.iterator)]); t('for', () => { for (const x of bad(Symbol.iterator)); }); t('destr', () => { const [a] = bad(Symbol.iterator); }); t('from', () => Array.from(bad(Symbol.iterator))); t('ta', () => Uint8Array.from(bad(Symbol.iterator))); t('ta', () => new Uint8Array(bad(Symbol.iterator))); t('map', () => new Map(bad(Symbol.iterator))); t('call', () => Math.max(...bad(Symbol.iterator)));
t('prim', () => `${bad(Symbol.toPrimitive)}`); t('prim', () => +bad(Symbol.toPrimitive)); t('prim', () => new Date(bad(Symbol.toPrimitive))); t('inst', () => ({}) instanceof bad(Symbol.hasInstance));
t('yield*', () => { function* g() { yield* bad(Symbol.iterator); } return [...g()]; });
t('using', () => { using x = {}; }); t('using', () => { using x = 5; }); t('using', () => { using x = { [Symbol.dispose]: 5 }; });
const o = { r: { next() { return { done: false }; }, return: 5, [Symbol.iterator]() { return this; } } }; t('ret', () => { for (const x of o.r) break; }); t('ret', () => { const [a] = o.r; }); t('ret', () => o.r[Symbol.iterator] && Iterator.prototype.some.call(o.r, () => true));
t('wrapret', () => { const w = Iterator.from({ next() { return {}; }, return: 5 }); return w.return(); });
t('gen', () => { function* g() { yield* { [Symbol.iterator]: () => ({ next: () => ({ done: false }), return: 5, throw: 6 }) }; } const i = g(); i.next(); return i.return(1); }); t('gen', () => { function* g() { yield* { [Symbol.iterator]: () => ({ next: () => ({ done: false }), throw: 6 }) }; } const i = g(); i.next(); return i.throw(1); }); t('gen', () => { function* g() { yield* { [Symbol.iterator]: () => ({ next: () => ({ done: false }) }) }; } const i = g(); i.next(); return i.throw(1); });
(async () => {
  const at = async (n, f) => { try { note(n, '=>', await f()); } catch (e) { note(n, e.name + ': ' + e.message); } };
  await at('ausing', async () => { await using x = {}; }); await at('ausing', async () => { await using x = 5; }); await at('ausing', async () => { await using x = { [Symbol.asyncDispose]: 5 }; }); await at('ausing', async () => { await using x = { [Symbol.dispose]: 5 }; });
  await at('forawait', async () => { for await (const x of bad(Symbol.asyncIterator)); }); await at('forawait', async () => { for await (const x of bad(Symbol.iterator)); }); await at('forawait', async () => { for await (const x of {}); }); await at('forawait', async () => { for await (const x of { [Symbol.asyncIterator]: () => 5 }); });
  await at('ayield*', async () => { async function* g() { yield* bad(Symbol.asyncIterator); } for await (const x of g()); }); await at('fa', () => Array.fromAsync(bad(Symbol.asyncIterator))); await at('fa', () => Array.fromAsync(bad(Symbol.iterator)));
  const AG = Object.getPrototypeOf(Object.getPrototypeOf((async function* () { })())); for (const m of ['next', 'return', 'throw']) { await at('ag', () => AG[m].call({})); await at('ag', () => AG[m].call(5)); }
  const AFS = Object.getPrototypeOf(AG); await at('dispose', () => ({ __proto__: AFS, return: 5 })[Symbol.asyncDispose]()); await at('dispose', () => ({ __proto__: Iterator.prototype, return: 5 })[Symbol.dispose]());
  t('then', () => Promise.resolve.call({}, 1)); t('then', () => Promise.all.call({}, [])); await at('all', () => Promise.all(5)); await at('all', () => Promise.all(bad(Symbol.iterator))); t('P', () => Promise(1)); t('P', () => new Promise(5)); t('P', () => new Promise()); t('try', () => Promise.try.call(5)); await at('try', () => Promise.try(5)); t('wr', () => Promise.withResolvers.call(5));
  t('fin', () => Promise.prototype.finally.call(5)); t('then', () => Promise.prototype.then.call(5)); t('species', () => { const p = Promise.resolve(1); p.constructor = { [Symbol.species]: 5 }; return p.then(); }); t('species', () => { const p = Promise.resolve(1); p.constructor = 5; return p.then(); });
})();
}
process.on('exit', () => {
  if (process.argv[2] === '--write') fs.writeFileSync(file, lines.join('\n') + '\n');
  const want = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
  for (let i = 0; i < Math.max(want.length, lines.length); i++) {
    if (lines[i] !== want[i]) { console.error(`${lines[i]}\n  expected: ${want[i]}`); process.exitCode = 1; }
  }
});
