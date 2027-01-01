// The `prototype` of a function is made when somebody asks for it. Nobody can tell.
// (Not asked here: Object.isFrozen of a function that is sealed. V8 says true although its `prototype` can be assigned.)
'use strict';
const vm = require('vm'), util = require('util');
const out = [];
const say = (...a) => out.push(a.map(x => typeof x === 'string' ? x : util.inspect(x, { depth: 1 })).join(' '));
const make = () => function f(a, b) { return a + b + (new.target ? 1 : 0); };
const flags = d => d && [d.writable, d.enumerable, d.configurable, 'get' in d, typeof d.value].join();

const ways = {
    read: f => f.prototype.constructor === f,
    twice: f => f.prototype === f.prototype && Object.getPrototypeOf(f.prototype) === Object.prototype,
    computed: f => f['proto' + 'type'] === f.prototype,
    reflect: f => Reflect.get(f, 'prototype', {}) === f.prototype,
    descriptor: f => { const d = Object.getOwnPropertyDescriptor(f, 'prototype'); return flags(d) + (d.value === f.prototype); },
    descriptors: f => Object.entries(Object.getOwnPropertyDescriptors(f)).map(([k, d]) => k + ' ' + flags(d)).join('; '),
    names: f => Object.getOwnPropertyNames(f).join() + Reflect.ownKeys(f).length + Object.keys(f).length,
    has: f => ['prototype' in f, f.hasOwnProperty('prototype'), Object.hasOwn(f, 'prototype'), f.propertyIsEnumerable('prototype')].join(),
    lookups: f => [f.__lookupGetter__('prototype'), f.__lookupSetter__('prototype')].join(),
    assign: f => { const p = { x: 1 }; f.prototype = p; return f.prototype === p && flags(Object.getOwnPropertyDescriptor(f, 'prototype')); },
    primitive: f => { f.prototype = 3; return [f.prototype, Object.getPrototypeOf(new f()) === Object.prototype].join(); },
    define: f => { Object.defineProperty(f, 'prototype', { writable: false }); return flags(Object.getOwnPropertyDescriptor(f, 'prototype')) + (f.prototype.constructor === f); },
    defineValue: f => { Object.defineProperty(f, 'prototype', { value: 7 }); return flags(Object.getOwnPropertyDescriptor(f, 'prototype')); },
    defineNothing: f => { Object.defineProperty(f, 'prototype', {}); return flags(Object.getOwnPropertyDescriptor(f, 'prototype')); },
    defineGetter: f => { try { Object.defineProperty(f, 'prototype', { get() { return 1; } }); } catch (e) { return e.message; } },
    defineListed: f => { try { Object.defineProperty(f, 'prototype', { enumerable: true }); } catch (e) { return e.message; } },
    delete: f => { try { return delete f.prototype; } catch (e) { return e.message.replace(/'(function|\[)[^]*$/, ''); } },
    freeze: f => { Object.freeze(f); return [Object.isFrozen(f), flags(Object.getOwnPropertyDescriptor(f, 'prototype')), Object.isFrozen(f.prototype)].join(); },
    frozen: f => { Object.preventExtensions(f); delete f.name; delete f.length; return [Object.isSealed(f), f.prototype.constructor === f].join(); },
    seal: f => { Object.seal(f); return [Object.isSealed(f), flags(Object.getOwnPropertyDescriptor(f, 'prototype'))].join(); },
    closed: f => { Object.preventExtensions(f); return f.prototype.constructor === f; },
    instance: f => [({}) instanceof f, new f() instanceof f, Object.create(f.prototype) instanceof f].join(),
    notInstance: f => [1 instanceof f, ({}) instanceof f].join(),
    create: f => Object.getPrototypeOf(new f()) === f.prototype,
    construct: f => { const g = make(); const o = Reflect.construct(f, [1, 2], g); return Object.getPrototypeOf(o) === g.prototype && !(o instanceof f); },
    builtin: f => { const o = Reflect.construct(Array, [], f); return Array.isArray(o) && Object.getPrototypeOf(o) === f.prototype; },
    extend: f => { class B extends f { } const b = new B(); return b instanceof f && Object.getPrototypeOf(B.prototype) === f.prototype; },
    inherited: f => { const a = Object.setPrototypeOf(() => 1, f), o = Object.create(f); return a.prototype === f.prototype && o.prototype === a.prototype && !Object.hasOwn(a, 'prototype') && !Object.hasOwn(o, 'prototype'); },
    setBelow: f => { const o = Object.create(f); o.prototype = 5; return [o.prototype, flags(Object.getOwnPropertyDescriptor(o, 'prototype')), f.prototype.constructor === f].join(); },
    setBelowFrozen: f => { Object.freeze(f); const o = Object.create(f); try { o.prototype = 5; } catch (e) { return e.message.replace(/object .*/, 'object'); } return 'set'; },
    proxy: f => { const p = new Proxy(f, {}); return p.prototype === f.prototype && flags(Object.getOwnPropertyDescriptor(p, 'prototype')); },
    proxyTrap: f => { const p = new Proxy(f, { get() { return 1; }, ownKeys(t) { return Reflect.ownKeys(t); } }); return p.prototype + Object.getOwnPropertyNames(p).join(); },
    proxyNew: f => { const p = new Proxy(f, {}); return Object.getPrototypeOf(new p()) === f.prototype; },
    bound: f => { const b = f.bind(null); return !('prototype' in b) && Object.getPrototypeOf(new b()) === f.prototype; },
    copied: f => Object.keys({ ...f }).length + Object.keys(Object.assign({}, f)).length,
    onto: f => { Object.assign(f, { prototype: 9, more: 1 }); return f.prototype + f.more; },
    added: f => { f.x = 1; f.y = 2; const p = f.prototype; f.z = 3; return p === f.prototype && Object.getOwnPropertyNames(f).join() + f.x + f.y + f.z; },
    shown: f => util.inspect(f, { showHidden: true }).replace(/\s+/g, ' '),
    forIn: f => { const l = []; for (const k in f) l.push(k); return l.length; },
    symbols: f => { f[Symbol.hasInstance]; return f.prototype.constructor.name; },
    text: f => f.toString().length + f.name + f.length,
};
for (const [name, way] of Object.entries(ways)) {
    say(name, String(way(make())), String(way(vm.runInThisContext('"use strict"; (function f(a, b) { return a + b; })'))));
    // and hot, with functions that were asked and others that were not
    let same = true, first;
    for (let i = 0; i < 300; i++) { const r = String(way(make())); first ??= r; if (r !== first) same = false; }
    if (!same) say(name, 'changes');
}

// sloppy, methods, arrows, async functions and generators
say([function () { }, () => 1, { m() { } }.m, async function () { }, function* () { }, async function* () { }, class { }].map(f => typeof f.prototype + Object.getOwnPropertyNames(f)));

// of another realm: the prototype comes from there
const ctx = vm.createContext({});
const theirs = vm.runInContext('(function () { return function g() { }; })', ctx);
for (let i = 0; i < 200; i++) {
    const g = theirs();
    if (Object.getPrototypeOf(g.prototype) === Object.prototype) throw new Error('of this realm');
    if (Object.getPrototypeOf(g.prototype) !== vm.runInContext('Object.prototype', ctx)) throw new Error('of no realm');
}

// constructors made anew each time, hot
function factory(i) {
    function T(x) { this.x = x; }
    if (i % 3 === 0) T.prototype.get = function () { return this.x; };
    if (i % 3 === 1) T.prototype = { get() { return this.x + 1; } };
    return T;
}
let sum = 0;
for (let i = 0; i < 6000; i++) { const T = factory(i), t = new T(i); if (!(t instanceof T)) throw new Error('not one'); sum += t.get ? t.get() : 1; }
say(sum);

// many that nobody asks, and one of them later
const kept = [];
for (let i = 0; i < 20000; i++) { const f = function () { return i; }; if (i % 1000 === 0) kept.push(f); }
say(kept.map(f => f() + (f.prototype.constructor === f ? '' : '!')));
if (global.gc) gc();
say(kept.every(f => f.prototype.constructor === f));
console.log(out.join('\n'));
// what only changes a flag of it, and is the first to come to it
for (const way of [(f, d) => Object.defineProperty(f, 'prototype', d), (f, d) => Reflect.defineProperty(f, 'prototype', d), (f, d) => Object.defineProperties(f, { prototype: d }), (f, d) => Object.defineProperty(new Proxy(f, {}), 'prototype', d)]) {
    for (const d of [{ writable: false }, { enumerable: false }, {}, { writable: true, configurable: false }, { value: 5 }, { value: undefined }, { enumerable: true }, { get() { return 1; } }]) {
        for (let i = 0; i < 4; i++) {
            const f = function (a, b) { }; let how;
            try { how = way(f, d); } catch (e) { how = `${e.name}: ${e.message}`; }
            const now = Object.getOwnPropertyDescriptor(f, 'prototype'), made = now.value;
            if (i === 3) console.log(typeof how === 'function' ? 'the function' : how, typeof made, now.writable, now.enumerable, now.configurable, made === null || typeof made !== 'object' || (made.constructor === f && new f() instanceof f));
        }
    }
}
// the same where the function has properties of its own
for (const close of [Object.seal, Object.freeze, Object.preventExtensions]) for (const more of [{}, { k1: 1, k5: 2 }, { get g() { return 1; } }, { 4: 4, [Symbol.for('s')]: 1 }]) {
    let line = ''; for (let i = 0; i < 60; i++) { const f = Object.defineProperties(function named(x) { }, Object.getOwnPropertyDescriptors(more)); close(f); const d = Object.getOwnPropertyDescriptor(f, 'prototype'); line = [Object.isSealed(f), Object.isExtensible(f), d.writable, d.configurable, d.value.constructor === f, Reflect.ownKeys(f).map(String)].join(); }
    console.log(line);
}
