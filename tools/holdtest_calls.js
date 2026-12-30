// Run by holdtest.mjs: PART/OF FROM [MODULE,...]. Each function is announced on stderr before it is called.
'use strict';
const gc = globalThis.gc, part = process.argv[2].split('/').map(Number), from = Number(process.argv[3]);
let budget = 0, made = 0;
const junk = () => { for (let i = 0; i < 20; i++) ({ x: [i, 'j' + i] }); };
const step = () => { if (budget-- <= 0) throw new Error('enough'); gc(); junk(); };
const fresh = (d) => (d > 2 ? { leaf: 'l' + made++ } : evil(d + 1));
function evil(d = 0, call = false) {
  let i = 0;
  const target = call ? function () {} : {};
  return new Proxy(target, {
    get(t, k, r) {
      step();
      if (k === 'prototype' && call) return t.prototype;
      if (k === 'length' || k === 'size') return 3;
      if (k === Symbol.iterator) return () => ({ __proto__: null, get next() { step(); let n = 0; return () => { step(); return { get done() { step(); return ++n > 3; }, get value() { step(); return fresh(d); } }; }; }, return() { step(); return {}; } });
      if (k === Symbol.asyncIterator || k === 'then' || k === Symbol.isConcatSpreadable) return undefined;
      if (k === Symbol.species || k === 'constructor') return i++ % 2 ? undefined : evil(d + 1, true);
      if (k === Symbol.toPrimitive || k === 'toString' || k === 'valueOf') return () => { step(); return 'p' + made++; };
      if (k === 'get' || k === 'set' || k === 'has' || k === 'keys' || k === 'next' || k === 'exec' || k === 'toJSON' || k === 'return' || k === 'add' || k === 'resolve' || k === 'callback') return evil(d + 1, true);
      if (k === 'done') return i++ > 3;
      if (k === 'index' || k === 'lastIndex') return i++;
      if (k === 'flags' || k === 'mode') return 'g'.concat('');
      if (k === 'raw') return ['a' + made++, 'b' + made++];
      if (k === 'writable' || k === 'enumerable' || k === 'configurable') return true;
      return typeof k === 'string' && k.length % 3 === 0 ? 's' + made++ : fresh(d);
    },
    has() { step(); return true; }, ownKeys(t) { step(); return ['a' + made, 'b' + made, ...Reflect.ownKeys(t)]; },
    getOwnPropertyDescriptor(t, k) { step(); return Reflect.getOwnPropertyDescriptor(t, k) ?? { value: fresh(d), writable: true, enumerable: true, configurable: true }; },
    apply() { step(); return fresh(d); }, construct() { step(); return i++ % 2 ? [] : fresh(d); }, getPrototypeOf(t) { step(); return Reflect.getPrototypeOf(t); },
    defineProperty(t, k, v) { step(); return Reflect.defineProperty(t, k, { ...v, configurable: true }); }, set(t, k, v) { step(); t[k] = v; return true; }, deleteProperty() { step(); return true; },
  });
}
const look = (v, d = 0) => { if (d > 3) return; if (v === null || (typeof v !== 'object' && typeof v !== 'function')) { String(typeof v === 'symbol' ? 1 : v); return; } for (const k of Reflect.ownKeys(v).slice(0, 20)) look(v[k], d + 1); };
const list = [];
const seen = new Set([globalThis.gc]);
const walk = (o, name, depth) => {
  if (o === null || (typeof o !== 'object' && typeof o !== 'function') || seen.has(o)) return;
  seen.add(o);
  if (typeof o === 'function') list.push([name, o]);
  if (depth > 3) return;
  let keys; try { keys = Reflect.ownKeys(o); } catch { return; }
  for (const k of keys) { let desc; try { desc = Object.getOwnPropertyDescriptor(o, k); } catch { continue; } const n = `${name}.${String(k)}`; if (!desc) continue; if (desc.get) list.push([n + ' get', desc.get]); if (desc.set) list.push([n + ' set', desc.set]); if ('value' in desc) walk(desc.value, n, depth + 1); }
};
const roots = process.argv[4] ? process.argv[4].split(',').map((m) => [m, require(m)]) : ['Object', 'Array', 'String', 'Number', 'Boolean', 'BigInt', 'Symbol', 'Function', 'RegExp', 'Date', 'Map', 'Set', 'WeakMap', 'WeakSet', 'WeakRef', 'FinalizationRegistry', 'Promise', 'Proxy', 'ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'Uint8Array', 'Float64Array', 'BigInt64Array', 'Error', 'AggregateError', 'SuppressedError', 'JSON', 'Math', 'Reflect', 'Atomics', 'Iterator', 'DisposableStack', 'AsyncDisposableStack', 'Temporal', 'Intl', 'encodeURIComponent', 'parseInt', 'eval', 'structuredClone', 'WebAssembly'].filter((n) => globalThis[n]).map((n) => [n, globalThis[n]]);
for (const [n, o] of roots) walk(o, n, 0);
for (const [n, s] of [['AI', '[][Symbol.iterator]()'], ['MI', 'new Map().entries()'], ['SI', 'new Set().values()'], ['StI', "''[Symbol.iterator]()"], ['RI', "'a'.matchAll(/a/g)"], ['Gen', '(function*(){})()'], ['AGen', '(async function*(){})()'], ['Help', '[].values().map(x=>x)'], ['Wrap', 'Iterator.from({next(){}})']]) walk(Object.getPrototypeOf((0, eval)(s)), n, 1);
walk(Object.getPrototypeOf(Uint8Array), 'Typed', 0);
const receivers = [() => evil(), () => evil(0, true), () => [evil(), evil(), evil()], () => 'abcabc', () => /(a)(?<n>b)?/g, () => new Map([[evil(), evil()], [1, evil()]]), () => new Set([evil(), 1]), () => new Uint8Array(8), () => [3, 1, 2].values(), () => new Date(1e12), () => new ArrayBuffer(16, { maxByteLength: 64 }), () => new DataView(new ArrayBuffer(16)), () => Promise.resolve(evil()), () => (function* () { yield fresh(0); yield fresh(0); })(), () => new Error('e', { cause: evil() }), () => [evil(), evil()].values().map((x) => (gc(), x)), () => new DisposableStack(), () => new WeakMap(), () => Symbol('q'), () => 5n, () => 5, () => (() => { function f(a) { return a; } return f; })()];
const argLists = [() => [], () => [evil(), evil(), evil(), evil()], () => [evil(0, true), evil(), evil()], () => [evil(), evil(0, true), evil()], () => [[evil(), evil(), evil()], evil(0, true)], () => ['a', evil(0, true), evil()], () => [{ get a() { gc(); return fresh(0); }, get b() { gc(); junk(); return fresh(0); }, get c() { gc(); junk(); return fresh(0); } }, evil(), evil()], () => [/a(b)?/g, evil(0, true)]];
process.on('uncaughtException', () => {}); process.on('unhandledRejection', () => {});
const SKIP = /^process|\.(exit|abort|kill|reallyExit|gc|trap|wait|waitAsync|pause)$|setFlags|runInDebug/;
let n = 0;
for (const [name, f] of list) {
  if (SKIP.test(name) || n++ % part[1] !== part[0] || n <= from) continue;
  process.stderr.write(`@${n} ${name}\n`);
  for (const args of argLists) {
    for (const recv of /prototype|^(AI|MI|SI|StI|RI|Gen|AGen|Help|Wrap)|Typed/.test(name) ? receivers : [() => undefined]) { budget = 60; try { look(Reflect.apply(f, recv(), args())); } catch (e) { if (!e || e.message === undefined) continue; } }
    budget = 60; try { look(Reflect.construct(f, args(), f)); } catch {}
    budget = 60; try { look(Reflect.construct(f, args(), evil(0, true))); } catch {}
  }
}
console.log('all done');
process.exit(0);
