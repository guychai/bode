'use strict';
// `instanceof` with classes that are built in and have their names in the code: machine code takes their prototypes for constants and stops at Object.prototype.
const vm = require('vm');
const names = ['Map', 'Object', 'Array', 'Promise', 'Error', 'TypeError', 'Function', 'RegExp', 'Uint8Array'];
const is = names.map((n) => new Function('o', `return o instanceof ${n};`));
// one place that meets one kind of object only, and one that meets all
const own = names.map((n) => Array.from({ length: 24 }, () => new Function('o', `return o instanceof ${n};`)));
const other = vm.createContext({});
class Under extends Map {}
class Far extends Under {}
const values = {
  'an object': {}, 'no prototype': Object.create(null), list: [1], Map: new Map(), under: new Under(), far: new Far(), made: Object.create(Map.prototype), 'made far': Object.create(new Far()),
  TypeError: new TypeError('x'), function: () => 1, class: Under, RegExp: /a/, bytes: new Uint8Array(2), buffer: Buffer.from('a'), promise: Promise.resolve(1), 'its own prototype': Map.prototype,
  'Object.prototype': Object.prototype, 'from elsewhere': vm.runInContext('({})', other), 'Map from elsewhere': vm.runInContext('new Map()', other), proxy: new Proxy(new Map(), {}),
  'hidden by a proxy': new Proxy({}, { getPrototypeOf: () => Map.prototype }), number: 5, text: 'a', undefined: undefined, null: null, symbol: Symbol('a'), big: 5n,
};
const row = (v, k) => names.map((n, i) => { let s = 0; for (let r = 0; r < 300; r++) s += own[i][k](v) ? 1 : 0; return s === 300 ? 'x' : s === 0 ? '.' : '?'; }).join('');
const mixed = (v) => is.map((f) => (f(v) ? 'x' : '.')).join('');
Object.keys(values).forEach((name, k) => { for (let r = 0; r < 20; r++) mixed(values[name]); console.log(name.padEnd(20), k < 24 ? row(values[name], k) : '', mixed(values[name])); });

// what an object is changes while the code is hot
const o = {}, isMap = (v) => v instanceof Map, count = (v) => { let s = 0; for (let i = 0; i < 400; i++) s += isMap(v) ? 1 : 0; return s; };
const out = [count(o)];
Object.setPrototypeOf(o, Map.prototype); out.push(count(o));
Object.setPrototypeOf(o, new Far()); out.push(count(o));
Object.setPrototypeOf(o, null); out.push(count(o));
const middle = {}, low = Object.create(middle);
out.push(count(low)); Object.setPrototypeOf(middle, Map.prototype); out.push(count(low)); Object.setPrototypeOf(middle, Object.prototype); out.push(count(low));
console.log(out.join(' '));
// and so does the class
const isArray = (v) => v instanceof Array, tell = () => { let s = 0; for (let i = 0; i < 400; i++) s += isArray([]) ? 1 : 0; return s; };
const say = [tell()];
Object.defineProperty(Array, Symbol.hasInstance, { value: () => false, configurable: true }); say.push(tell());
delete Array[Symbol.hasInstance]; say.push(tell());
const Old = Array;
globalThis.Array = class extends Old {}; say.push(tell());
globalThis.Array = Old; say.push(tell());
try { Old.prototype = {}; } catch (e) { say.push(e.constructor === TypeError); }
say.push(tell(), Reflect.setPrototypeOf(Object.prototype, {}), tell());
console.log(say.join(' '));
// a native function without a prototype of its own gets one
const f = Math.max, isMax = (v) => v instanceof f;
Object.defineProperty(f, 'prototype', { value: Map.prototype, configurable: true });
let n = 0;
for (let i = 0; i < 400; i++) n += isMax(values.Map) ? 1 : 0;
Object.defineProperty(f, 'prototype', { value: Old.prototype });
for (let i = 0; i < 400; i++) n += isMax(values.Map) ? 1 : 0;
console.log(n);
