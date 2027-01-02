// For tools/bench/builtins.mjs --calls: loaded with --require into a program that Node runs, counts which built-in functions the program itself calls, and how: the number of arguments and the types
// of the first two, and how long the receiver is. Node's own modules hold the originals and are not counted, nor are other contexts, as those of jest's tests.
// In the place of each function stands a proxy, which has its name, length and text. Left out are iterators of arrays and what makes arrays of a species, which spreads and other functions ask for.
'use strict';
const fs = require('node:fs'), path = require('node:path'), dir = process.env.COUNT_CALLS, { apply, construct, ownKeys, defineProperty, getOwnPropertyDescriptor } = Reflect, { isArray } = Array, NativeProxy = Proxy, { isInteger } = Number;
const { isRegExp, isTypedArray } = require('node:util').types, all = [], made = new Map(), TYPES = 12;
const type = (v) => { switch (typeof v) { case 'undefined': return 0; case 'boolean': return 2; case 'number': return isInteger(v) ? 3 : 4; case 'string': return 5; case 'symbol': return 6; case 'bigint': return 7; case 'function': return 8; default: return v === null ? 1 : isArray(v) ? 9 : isRegExp(v) ? 10 : 11; } };
// what runs regular expressions asks their `exec` and flags, which is not the program's doing
let within = 0;
const count = (c, self, args, last) => {
  const n = args.length, at = ((n > 6 ? 6 : n) * TYPES + (n > 0 ? type(args[0]) : 0)) * TYPES + (n > 1 ? type(args[1]) : 0);
  c.calls[at]++;
  if (typeof self === 'string' || isArray(self)) c.sizes[at] += self.length;
  if (last) last.key = `${c.name}|${at}`;
};
let last = null;
function wrap(f, name, kind) {
  const had = made.get(f);
  if (had) return had;
  const c = { name, calls: new Float64Array(7 * TYPES * TYPES), sizes: new Float64Array(7 * TYPES * TYPES) }, guard = /^String#(match|matchAll|replace|replaceAll|search|split)$|^RegExp#test$/.test(name), quiet = /^RegExp#(exec|get )/.test(name);
  all.push(c);
  const p = new NativeProxy(f, {
    apply(t, self, args) {
      if (quiet && within > 0) return apply(t, self, args);
      count(c, self, args, last);
      if (!guard) return apply(t, self, args);
      within++;
      try { return apply(t, self, args); } finally { within--; }
    },
    ...(kind === 'class' && { construct(t, args, to) { count(c, undefined, args, last); return construct(t, args, to === p ? t : to); } }),
  });
  made.set(f, p);
  return p;
}
const TypedArray = Object.getPrototypeOf(Uint8Array), It = Iterator;
const G = { String, Array, Object, Number, Boolean, Symbol, Reflect, JSON, RegExp, Map, Set, WeakMap, WeakSet, Math, BigInt, Function, Date, Error, ArrayBuffer, DataView, Uint8Array, TypedArray, Iterator: It, Atomics };
function members(o, before) {
  for (const k of ownKeys(o)) {
    if (k === 'constructor' || k === 'prototype' || typeof k === 'symbol' || k === 'raw' || k === 'prepareStackTrace' || (before === 'Array#' && k === 'values')) continue;
    const d = getOwnPropertyDescriptor(o, k);
    if (!d.configurable) continue;
    if (typeof d.value === 'function') d.value = wrap(d.value, `${before}${k}`);
    else if (d.get && !before.endsWith('.')) { d.get = wrap(d.get, `${before}get ${k}`); if (d.set) d.set = wrap(d.set, `${before}set ${k}`); } else continue;
    defineProperty(o, k, d);
  }
}
// (first, as `Number.parseInt` is the same function)
for (const g of ['parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI', 'escape', 'unescape']) globalThis[g] = wrap(globalThis[g], g);
for (const g in G) { members(G[g], `${g}.`); if (G[g].prototype) members(G[g].prototype, `${g}#`); }
for (const g of ['String', 'Object', 'Number', 'Boolean', 'Symbol', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Date', 'BigInt']) {
  const p = wrap(globalThis[g], g, 'class');
  defineProperty(globalThis[g].prototype, 'constructor', { value: p, writable: true, configurable: true });
  globalThis[g] = p;
}
if (dir) {
  // a server is ended at any moment: it says each second what there is, and begins anew after the first 2000 requests or messages, when it is warm
  let asked = 0, warm = null;
  const sums = () => { const o = {}; for (const c of all) c.calls.forEach((n, at) => { if (n > 0) o[`${c.name}|${at}`] = [n, c.sizes[at]]; }); return o; };
  const say = () => fs.writeFileSync(path.join(dir, `${process.pid}-${require('node:worker_threads').threadId}.json`), JSON.stringify({ what: process._eval ?? process.argv.slice(1).map((a) => path.basename(a)).join(' '), asked, warm, sums: sums() }));
  const events = require('node:events').prototype, { emit } = events;
  events.emit = function (name, ...args) { if ((name === 'request' || name === 'message') && ++asked === 2000) warm = sums(); return apply(emit, this, [name, ...args]); };
  process.on('exit', say);
  setInterval(say, 1000).unref();
}
/** What a function notes as its key when it runs: to find the form of builtins_forms.cjs that is like a call. */
exports.keys = (f) => { const seen = {}; last = { set key(k) { seen[k] = true; } }; try { f(); } catch { /* the form says so itself */ } last = null; return ownKeys(seen); };
