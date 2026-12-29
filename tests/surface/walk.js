'use strict';
// What a program can see of all that is built in: the globals and the public modules with their keys, attributes, prototypes, names, lengths and the order of keys.
// Prints JSON of [what, text] pairs. tools/surfacetest.mjs runs it in Node and in bode.
const { builtinModules } = require('module');
const seen = new Map(), todo = [], lines = [];
const isHeld = (v) => (typeof v === 'object' && v !== null) || typeof v === 'function';
const add = (v, path) => { if (isHeld(v) && !seen.has(v)) { seen.set(v, path); todo.push(v); } };
const byName = (a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
// Symbols of Node's and undici's own code, which no program can name, and what begins with _ in objects of the process.
const isInner = (k) => (typeof k === 'symbol' ? !Symbol.keyFor(k) && !/^Symbol\((Symbol\.|nodejs\.)/.test(String(k)) : false);
// What depends on the machine, the time or what has run so far.
const CHANGES = /(^|\W)process\)?\.(env|argv|execArgv|config|versions|features|report|moduleLoadList|release|mainModule|_events|domain|_exiting)$|\._events$|(\.|^)_cache$|\._pathCache$|globalAgent$|\.nodeTiming$/;

const O = Object.prototype;
const first = {
  'Object.prototype': O, 'Function.prototype': Function.prototype, 'Array.prototype': Array.prototype, 'Iterator.prototype': Iterator.prototype,
  'AsyncFunction.prototype': Object.getPrototypeOf(async () => {}), 'GeneratorFunction.prototype': Object.getPrototypeOf(function* () {}),
  'AsyncGeneratorFunction.prototype': Object.getPrototypeOf(async function* () {}), TypedArray: Object.getPrototypeOf(Uint8Array),
  'TypedArray.prototype': Object.getPrototypeOf(Uint8Array.prototype), ArrayIterator: Object.getPrototypeOf([][Symbol.iterator]()),
  MapIterator: Object.getPrototypeOf(new Map()[Symbol.iterator]()), SetIterator: Object.getPrototypeOf(new Set()[Symbol.iterator]()),
  StringIterator: Object.getPrototypeOf(''[Symbol.iterator]()), RegExpStringIterator: Object.getPrototypeOf('a'.matchAll(/a/g)),
};
for (const n in first) add(first[n], n);
for (const k of Reflect.ownKeys(globalThis).sort(byName)) { const d = Reflect.getOwnPropertyDescriptor(globalThis, k); if ('value' in d) add(d.value, String(k)); }
add(globalThis, 'globalThis');
for (const m of [...builtinModules].sort()) {
  if (/^_|^sys$|^punycode$|\/promises$/.test(m) && !m.startsWith('_http')) continue;
  try { add(require(m), `require(${m})`); } catch (e) { lines.push([`require(${m})`, `throws ${e.message}`]); }
}
const show = (v, path) => {
  if (isHeld(v)) return seen.get(v) === path ? `<${typeof v}>` : `<${typeof v} ${seen.get(v)}>`;
  if (typeof v === 'string' && /process\)?\.(argv0|execPath|title)$|globalPaths/.test(path)) return 'a string';
  if (typeof v === 'string') return JSON.stringify(v).slice(0, 60);
  return typeof v === 'number' && /process|performance/i.test(path) ? 'a number' : String(v);
};
while (todo.length) {
  const o = todo.shift(), path = seen.get(o);
  if (path.length > 150 || CHANGES.test(path) || o === module || o === module.exports) continue;
  const p = Object.getPrototypeOf(o);
  add(p, `${path}.__proto__`);
  lines.push([`${path} itself`, `${O.toString.call(o)} of ${p === null ? null : seen.get(p)}${Object.isExtensible(o) ? '' : ', not extensible'}`]);
  // (whether a plain function has a `prototype` tells only if it was written as a function or as a method)
  const keys = Reflect.ownKeys(o).filter((k) => !isInner(k) && !(typeof k === 'string' && /^\d+$/.test(k) && +k > 20));
  for (const k of keys.toSorted(byName)) {
    const q = `${path}.${String(k)}`, d = Reflect.getOwnPropertyDescriptor(o, k);
    if (typeof o === 'function' && k === 'prototype' && isHeld(d.value) && Reflect.ownKeys(d.value).length === 1 && Object.hasOwn(d.value, 'constructor') && p === Function.prototype) {
      seen.set(d.value, q); continue;
    }
    for (const w of ['value', 'get', 'set']) if (w in d) add(d[w], w === 'value' ? q : `${q}[${w}]`);
    const what = 'value' in d ? show(d.value, q) : [d.get && 'get', d.set && 'set'].filter(Boolean).join(' ');
    lines.push([q, `${what} ${d.writable ? 'w' : '-'}${d.enumerable ? 'e' : '-'}${d.configurable ? 'c' : '-'}`]);
  }
  lines.push([`${path} order`, keys.filter((k) => k !== 'prototype').map(String)]);
}
process.stdout.write(JSON.stringify(lines));
