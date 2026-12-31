'use strict';
// Copies of values never run the traps of a proxy among the prototypes of what they copy, for messages and v8.serialize() as well. Where the library asks
// for such an object, a trap could empty the array, object or collection that is being copied. Compared with Node by the text beside this.
const v8 = require('v8');
const { MessageChannel, receiveMessageOnPort } = require('worker_threads');
v8.setFlagsFromString('--expose-gc');
const gc = require('vm').runInNewContext('gc');
let traps = 0;
/** An object whose prototype is a proxy that does `f` when it is asked for anything. */
function proxied(target, base, f) {
  const trap = (name) => (...args) => { traps++; f(); gc(); return Reflect[name](...args); };
  return Object.setPrototypeOf(target, new Proxy(base, { get: trap('get'), has: trap('has'), getPrototypeOf: trap('getPrototypeOf'), getOwnPropertyDescriptor: trap('getOwnPropertyDescriptor') }));
}
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const cases = {
  array() { const a = many(50, (i) => ({ i })); return proxied(a, Array.prototype, () => { a.length = 0; }); },
  inArray() { const a = [null, ...many(50, (i) => ({ i }))]; a[0] = proxied({}, Object.prototype, () => { a.length = 1; }); return a; },
  inObject() { const o = { e: null }; for (let i = 0; i < 20; i++) o['k' + i] = { i }; o.e = proxied({ x: 1 }, Object.prototype, () => { for (const k in o) if (k !== 'e') delete o[k]; }); return o; },
  inMap() { const m = new Map(); m.set(proxied({}, Object.prototype, () => m.clear()), 1); for (let i = 0; i < 20; i++) m.set(i, { i }); return m; },
  inSet() { const s = new Set(); s.add(proxied({}, Object.prototype, () => s.clear())); for (let i = 0; i < 20; i++) s.add({ i }); return s; },
  buffer() { const b = new ArrayBuffer(100000); return [b, proxied({}, Object.prototype, () => { if (!b.detached) b.transfer(); }), new Uint8Array(b, 0, 10)]; },
};
const ways = {
  clone: structuredClone,
  serialize: (x) => v8.deserialize(v8.serialize(x)),
  post(x) { const { port1, port2 } = new MessageChannel(); port1.postMessage(x); const { message } = receiveMessageOnPort(port2); port1.close(); return message; },
};
const plain = (x) => JSON.stringify(x, (k, v) => (v instanceof Map ? { map: [...v] } : v instanceof Set ? { set: [...v] } : v instanceof ArrayBuffer ? v.byteLength : v));
for (const [way, copy] of Object.entries(ways)) for (const [name, make] of Object.entries(cases)) console.log(way, name, plain(copy(make())));
console.log('traps', traps);

// methods of the program in place of those that the library may use
{
  const a = many(50, (i) => ({ i })), { has } = WeakMap.prototype, { has: inSet } = WeakSet.prototype;
  class Kind {}
  a[0] = new Kind();
  const shrink = (f) => function (x) { a.length = Math.min(a.length, 2); gc(); return f.call(this, x); };
  WeakMap.prototype.has = shrink(has); WeakSet.prototype.has = shrink(inSet);
  try { structuredClone(a); v8.serialize(a); } finally { WeakMap.prototype.has = has; WeakSet.prototype.has = inSet; }
  console.log('alive');
}
