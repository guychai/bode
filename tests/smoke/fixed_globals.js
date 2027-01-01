'use strict';
// The library's own functions are constants for hot code, until a program changes one: in the object, by its name, by a declaration, or by taking it away.
const vm = require('vm');
const out = [];
const run = (f, n) => { let r; for (let i = 0; i < 300; i++) r = f(n); return r; };
const say = (name, v) => out.push(name + ' ' + JSON.stringify(v));
const attempt = (f) => { try { return f(); } catch (e) { return e.name + ': ' + e.message; } };

const floors = (n) => { let r = 0; for (let i = 0; i < n; i++) r += Math.floor(i / 3); return r; };
const most = (n) => { let r = 0; for (let i = 0; i < n; i++) r = Math.max(r, i % 7, -i); return r; };
const products = (n) => { let h = 1; for (let i = 0; i < n; i++) h = Math.imul(h ^ i, 16777619); return h; };
const mixed = (n) => { let r = 0; for (let i = 0; i < n; i++) r += Object.keys({ a: i, b: 1 }).length + (Array.isArray([i]) ? 1 : 0) + Number.isInteger(i / 2) + String.fromCharCode(65 + i).length + parseInt('7' + i) + Array.prototype.slice.call([1, 2, 3], i % 3).length; return r; };
const made = (n) => { let r = 0; for (let i = 0; i < n; i++) { const m = new Map([[i, 1]]); const u = new Uint8Array(3); m.set(9, u); r += m.size + u.length + new Set([1, i]).size; } return r; };
const all = () => [floors, most, products, mixed, made].map((f) => attempt(() => run(f, 20)));
say('first', all());

const { floor, max } = Math;
Math.floor = (x) => floor(x) + 1;
say('floor', all());
Math.floor = floor;
say('floor again', all());
delete Math.max;
say('no max', all());
Math.max = max;
say('max again', all());
Object.defineProperty(Math, 'imul', { get() { return (a, b) => a + b | 0; }, configurable: true });
say('a getter', all());

const isArray = Array.isArray;
Array.isArray = () => false;
say('isArray', all());
Array.isArray = isArray;
const slice = Array.prototype.slice;
Array.prototype.slice = function (n) { return { length: n }; };
say('slice', all());
Array.prototype.slice = slice;
const { Map: OldMap, Object: OldObject, Math: OldMath } = globalThis;
globalThis.Map = class extends OldMap { get size() { return 100; } };
say('Map', all());
globalThis.Map = OldMap;
globalThis.Object = { keys: () => 'abcdefg' };
say('Object', all());
globalThis.Object = OldObject;
globalThis.Math = { __proto__: OldMath, floor: () => 7 };
say('Math', all());
delete globalThis.Math;
say('no Math', all());
Object.defineProperty(globalThis, 'Math', { value: OldMath, writable: true, configurable: true });
say('Math again', all());
Object.defineProperty(globalThis, 'Set', { get() { return class { size = 50; }; }, configurable: true });
say('Set', all());

// a script declares the name
vm.runInThisContext('const Number = { isInteger: () => 1000 };');
say('declared', all());
vm.runInThisContext('var parseInt = () => 5; function String() {} String.fromCharCode = () => "xyz";');
say('var and function', all());

// it changes within the loop itself
const inside = (n) => { let r = 0; for (let i = 0; i < n; i++) { if (i === 15) Math.abs = () => 1000; if (i === 18) Math.abs = abs; r += Math.abs(-i); } return r; };
const abs = Math.abs;
say('inside', run(inside, 20));
const sneaky = (n) => { let r = 0; for (let i = 0; i < n; i++) r += Math.sign(i - 3) + { valueOf() { if (i === n - 3) Math.sign = () => 77; return 1; } } * 1; return r; };
say('on the way', sneaky(300)); say('after it', sneaky(10));

// another context has functions of its own
const other = vm.createContext({});
const f = vm.runInContext('(n) => { let r = 0; for (let i = 0; i < n; i++) r += Math.floor(i / 2) + Math.min(i, 3); return r; }', other);
say('other', run(f, 20)); vm.runInContext('Math.min = () => 50; Math = { floor: Math.floor, min: Math.min };', other); say('other changed', run(f, 20)); say('not here', Math.min(1, 2));
say('flags', [Object.getOwnPropertyDescriptor(globalThis, 'JSON'), Object.getOwnPropertyDescriptor(Math, 'floor')].map((d) => [d.writable, d.enumerable, d.configurable]));

// each call reads the name once, and nothing but the change tells that there is something else behind it
const NAMES = ['WeakMap', 'WeakSet', 'Promise', 'Symbol', 'RegExp', 'Error', 'Reflect', 'Date', 'URIError', 'DataView', 'Proxy', 'BigInt'];
const read = Object.fromEntries(NAMES.map((n) => [n, new Function(`return ${n};`)]));
const twice = Object.fromEntries(NAMES.map((n) => [n, new Function('change', `const was = ${n}; change(); return [was, typeof ${n} === 'undefined' ? 'gone' : ${n}];`)]));
const nothing = () => {}, old = Object.fromEntries(NAMES.map((n) => [n, globalThis[n]]));
const heat = () => { for (const n of NAMES) for (let i = 0; i < 400; i++) { read[n](); twice[n](nothing); } };
const show = (v) => typeof v === 'function' ? 'function ' + v.name : typeof v === 'object' ? 'object' : `${v}`;
const changes = {
  WeakMap: () => { WeakMap = 1; },
  WeakSet: () => { Reflect.set(globalThis, 'WeakSet', 2); },
  Promise: () => { Object.defineProperty(globalThis, 'Promise', { value: 3 }); },
  Symbol: () => { Object.defineProperty(globalThis, 'Symbol', { get: () => 4 }); },
  RegExp: () => { Object.assign(globalThis, { RegExp: 5 }); },
  Error: () => { vm.runInThisContext('let Error = 6;'); },
  Reflect: () => { delete globalThis.Reflect; globalThis.Reflect = 7; },
  Date: () => { delete globalThis.Date; },
  URIError: () => { Object.defineProperty(globalThis, 'URIError', { enumerable: true }); globalThis.URIError = 8; },
  DataView: () => { (0, eval)('var DataView = 9;'); },
  Proxy: () => { (0, eval)('function Proxy() {}'); },
  BigInt: () => { vm.runInThisContext('class BigInt { static x = 1; }'); },
};
heat();
for (const n of NAMES) say(n, [show(read[n]()), ...twice[n](changes[n]).map(show), attempt(() => show(read[n]())), twice.Proxy(nothing).map(show)[1]]);
for (const n of ['WeakMap', 'WeakSet', 'Promise', 'RegExp', 'Date', 'DataView']) Object.defineProperty(globalThis, n, { value: old[n], writable: true, enumerable: false, configurable: n !== 'DataView' });
for (const n of ['WeakMap', 'WeakSet', 'Promise', 'RegExp', 'Date', 'DataView']) { let ok = 0; for (let i = 0; i < 400; i++) if (read[n]() === old[n] && twice[n](nothing)[1] === old[n]) ok++; say(n + ' again', ok); }
globalThis.Date = 10;
say('and once more', [read.Date(), ...twice.Date(() => { globalThis.Date = old.Date; }).map(show), show(read.Date())]);
// a name that comes and goes around them moves nothing
for (let i = 0; i < 300; i++) { globalThis['name' + i] = i; if (i % 3) delete globalThis['name' + (i - 1)]; }
say('others', NAMES.map((n) => attempt(() => show(read[n]()))));
// two contexts take turns, and one of them changes
const [c1, c2] = [vm.createContext({}), vm.createContext({})], text = '(() => [typeof Map, typeof Set])';
const [f1, f2] = [vm.runInContext(text, c1), vm.runInContext(text, c2)];
for (let i = 0; i < 400; i++) { f1(); f2(); }
vm.runInContext('Map = 1; Set = "text";', c1);
say('contexts', [f1(), f2(), typeof Map]);
console.log(out.join('\n'));
