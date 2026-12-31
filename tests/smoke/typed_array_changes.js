// Atomics and typed arrays whose buffer is detached or cut short while the arguments are converted: what is thrown, and in which order arguments are read.
'use strict';
let log = [];
const L = (name, value, then) => ({ valueOf() { log.push(name); then?.(); return value; } });
const t = (name, f) => { log = []; let r; try { r = f(); r = ArrayBuffer.isView(r) ? `${r.constructor.name} ${r}` : String(r); } catch (e) { r = `${e.name}: ${e.message}`; } console.log(name, log.join(), r); };
const make = () => { const b = new ArrayBuffer(16, { maxByteLength: 32 }); return [new Int32Array(b, 0, 4), new Int32Array(b), new Int32Array(4)]; };
const ends = { detach: (a) => a.buffer.transfer(), cut: (a) => a.buffer.resizable ? a.buffer.resize(4) : a.buffer.transfer() };
for (const op of ['add', 'and', 'compareExchange', 'exchange', 'load', 'or', 'store', 'sub', 'xor']) for (const end of ['detach', 'cut']) for (const k of [0, 2]) {
  const a = make()[k]; t(`${op} ${end} ${k}`, () => Atomics[op](a, L('index', 1), L('value', 1, () => ends[end](a)), L('new', 2)));
  t(`${op} again`, () => Atomics[op](a, L('index', 1), 1, 1));
}
for (const v of [1.5, NaN, '3', null, undefined, 7]) t('pause', () => Atomics.pause(v));
for (const f of [(a) => Atomics.waitAsync(a, 0, 0), (a) => Atomics.wait(a, 0, 0), (a) => Atomics.notify(a, 0)]) t('gone', () => { const a = new Int32Array(2); a.buffer.transfer(); return f(a); });
for (const f of [() => BigInt(Symbol('q')), () => new BigInt64Array([Symbol()]), () => BigInt.asIntN(3, Symbol('q')), () => new BigInt64Array(1).fill(Symbol('q'))]) t('symbol', f);
for (const end of ['detach', 'cut']) for (const k of [0, 1, 2]) {
  const go = (name, f) => { const a = make()[k]; a.set([5, 6, 7, 8]); t(`${name} ${end} ${k}`, () => f(a, () => ends[end](a))); };
  go('fill', (a, H) => a.fill(L('value', 1), L('start', 0), L('end', 4, H)));
  go('copyWithin', (a, H) => a.copyWithin(L('to', 0, H), L('start', 1), L('end', 4)));
  go('with', (a, H) => a.with(L('index', 1), L('value', 9, H)));
  go('set', (a, H) => a.set([L('v0', 1, H), L('v1', 2)], L('offset', 1)));
  go('slice', (a, H) => a.slice(L('start', 0), L('end', 3, H)));
  go('map', (a, H) => a.map((v, i) => { log.push(v); if (i === 1) H(); return v; }));
  for (const m of ['reduce', 'reduceRight', 'keys', 'values', 'findLastIndex', 'findLast', 'at']) go(m, (a, H) => { H(); return a[m](() => 1); });
}
for (const v of [5, null, undefined, 'x', {}]) t('map', () => new Uint8Array(2).map(v));
