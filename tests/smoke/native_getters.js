'use strict';
// Getters that are built in, read by hot code: of regular expressions, symbols, buffers, memories and `__proto__`, also where a program changes them, before and after the code is hot
const out = [];
const say = (name, ...v) => out.push(`${name}: ${v.map((x) => (typeof x === 'string' ? x : String(x))).join(' ')}`);
const hot = (f, ...a) => { let r; for (let i = 0; i < 3000; i++) r = f(...a); return r; };
const safe = (f) => (...a) => { try { return f(...a); } catch (e) { return `${e.name}: ${e.message}`; } };

// what there is to read
const re = /a+/giu, memory = new WebAssembly.Memory({ initial: 1, maximum: 3 }), room = new ArrayBuffer(8, { maxByteLength: 16 });
say('flags', hot((r) => r.flags, re), hot((r) => r.source, re), hot((r) => [r.global, r.sticky, r.unicode, r.hasIndices].join(), re));
say('symbol', hot((s) => s.description, Symbol('one')), hot((s) => s.description, Symbol()), hot((s) => `${s.description}!`, Symbol('')));
say('buffer', hot((b) => `${b.maxByteLength} ${b.resizable} ${b.detached}`, room), hot((m) => m.buffer.byteLength, memory));
say('proto', hot((o) => o.__proto__ === Object.prototype, { a: 1 }), hot((o) => o.__proto__ === Array.prototype, [1]), hot((o) => o.__proto__ === String.prototype, 'x'), hot((o) => o.__proto__ === Number.prototype, 5), hot((o) => o.__proto__ === Boolean.prototype, true));

// symbols: getters, methods, what is not there, and a place that gets something else late
{
  const f = (s) => `${s.toString()} ${s.nothing} ${s.valueOf() === s} ${s.description}`, g = (s) => { const t = s; return [t.description, t.missing].join(); };
  say('of a symbol', hot(f, Symbol('q')), f(Symbol.iterator), f({ description: 'object', toString: () => 'o' }), f('text'), f(1n), hot(f, Symbol('r')), hot(g, Symbol('v')), safe(g)(undefined));
  Symbol.prototype.nothing = 5;
  const late = f(Symbol('q'));
  delete Symbol.prototype.nothing;
  say('of a symbol', late, f(Symbol('q')));
}

// one that gives something else each time
{
  const f = (m) => m.buffer.byteLength;
  const a = hot(f, memory);
  memory.grow(1);
  say('grown', a, f(memory), hot(f, memory));
  const g = (b) => b.detached, b = new ArrayBuffer(4), c = hot(g, b);
  b.transfer();
  say('detached', c, g(b));
}

// the value stays on the stack under the result, also where methods are called on what a getter gives
say('call', hot((r) => r.flags.includes('g') && r.source.length, re), hot((s) => s.description.toUpperCase(), Symbol('up')));
{
  const o = { re, n: 0 };
  hot((o) => { o.n += o.re.lastIndex + (o.re.global ? 1 : 0); }, o);
  say('sum', o.n);
}

// several kinds of objects at one place
{
  const all = [/a/g, { flags: 'own' }, /b/, Object.create(/c/g, { flags: { value: 'hidden' } }), 'text', [1], new (class { get flags() { return 'class'; } })()];
  const f = (x) => x.flags;
  let s = '';
  for (let i = 0; i < 4000; i++) { const x = all[i % all.length]; const v = f(x); if (i >= 4000 - all.length) s += `${v},`; }
  say('mixed', s);
}

// within a small function that becomes a part of its caller, in a `try`, and from a function that gets other things late
{
  const isGlobal = (r) => r.global, count = (r, n) => { let k = 0; for (let i = 0; i < n; i++) if (isGlobal(r)) k++; return k; };
  say('inner', count(re, 5000), count(/x/, 5000));
  const f = safe((r) => r.global);
  hot(f, re);
  say('refused', f(Object.create(RegExp.prototype)), f({}), f(RegExp.prototype), f(null), hot(f, Object.create(RegExp.prototype)));
  const d = safe((s) => Object.getOwnPropertyDescriptor(Symbol.prototype, 'description').get.call(s));
  say('refused', hot(d, Symbol('x')), d({}), d(1));
}

// where the error comes from
{
  const f = (r) => r.global, at = (r) => { try { f(r); } catch (e) { return e.stack.split('\n').slice(0, 3).map((l) => l.trim().replace(/\(.*[\\/]/, '(').replace(/:\d+:\d+\)/, ')')).join(' | '); } };
  hot(f, re);
  say('trace', at(Object.create(RegExp.prototype)));
}

// changes of the program: own properties, the getter itself, and back
{
  const f = (r) => r.sticky, keep = Object.getOwnPropertyDescriptor(RegExp.prototype, 'sticky');
  const a = hot(f, re);
  const own = /a/y;
  Object.defineProperty(own, 'sticky', { value: 'own' });
  const b = f(own);
  Object.defineProperty(RegExp.prototype, 'sticky', { get() { return `mine ${this.source}`; }, configurable: true });
  const c = f(re), d = hot(f, re);
  Object.defineProperty(RegExp.prototype, 'sticky', { value: 7, configurable: true });
  const e = f(re);
  delete RegExp.prototype.sticky;
  const g = f(re);
  Object.defineProperty(RegExp.prototype, 'sticky', keep);
  say('changed', a, b, c, d, e, g, f(re), hot(f, /q/y));
}
{
  const f = (s) => s.description, keep = Object.getOwnPropertyDescriptor(Symbol.prototype, 'description'), s = Symbol('d');
  const a = hot(f, s);
  Object.defineProperty(Symbol.prototype, 'description', { get() { return typeof this; }, configurable: true });
  const b = f(s), c = hot(f, s);
  Object.defineProperty(Symbol.prototype, 'description', keep);
  say('of symbols', a, b, c, f(s));
  const o = (x) => x.__proto__;
  hot(o, {});
  say('own __proto__', o({ ['__proto__']: 3 }), o(Object.create(null)), o(Object.create({ get __proto__() { return 'above'; } })));
}

// getters of a program on the prototypes of primitive values
{
  Object.defineProperty(String.prototype, 'loud', { get() { return `${typeof this} ${this.toUpperCase()}`; }, configurable: true });
  Object.defineProperty(Number.prototype, 'twice', { get: new Function('return typeof this + this * 2'), configurable: true });
  Object.defineProperty(Array.prototype, 'last', { get() { return this[this.length - 1]; }, configurable: true });
  say('primitive', hot((s) => s.loud, 'ab'), hot((n) => n.twice, 4), hot((n) => n.twice, 1.5), hot((a) => a.last, [1, 2, 3]), hot((a) => a.last, []));
  delete String.prototype.loud;
  delete Number.prototype.twice;
  delete Array.prototype.last;
}

// objects and getters of another context, in code that is hot with those of this one and the other way round
{
  const vm = require('vm'), there = vm.createContext({}), run = (x) => vm.runInContext(x, there);
  const theirs = run('({ re: /b/y, symbol: Symbol("theirs"), room: new ArrayBuffer(4), memory: new ArrayBuffer(8, { maxByteLength: 9 }), list: [1], bare: Object.create(RegExp.prototype), P: RegExp.prototype })');
  const fs = { flags: (x) => x.flags, sticky: (x) => x.sticky, source: (x) => x.source, description: (x) => x.description, detached: (x) => x.detached, proto: (x) => x.__proto__ };
  const from = (e) => `${e.message} (${e instanceof TypeError ? 'of here' : e instanceof run('TypeError') ? 'of there' : 'of neither'})`;
  const ask = (f, x) => { try { const v = f(x); return typeof v === 'object' ? (v === run('Array.prototype') ? 'their array' : v === Array.prototype ? 'our array' : 'other') : v; } catch (e) { return from(e); } };
  const r = [];
  for (const [a, b] of [[re, theirs.re], [theirs.re, re]]) for (const k of ['flags', 'sticky', 'source']) { const f = eval(fs[k].toString()); hot(f, a); r.push(ask(f, b), ask(f, a), ask(f, theirs.bare), ask(f, theirs.P), ask(f, RegExp.prototype)); }
  for (const k of ['description', 'detached', 'proto']) for (const x of [theirs.symbol, theirs.room, theirs.list, Symbol('ours'), [2]]) { const f = eval(fs[k].toString()); hot(f, x); r.push(ask(f, x), ask(f, [1]), ask(f, theirs.list), ask(f, theirs.symbol)); }
  say('another context', r.join(', '));
  // one that is replaced there, and not here; and code of there that gets objects of here
  const f = (x) => x.sticky, g = run('(x) => x.sticky');
  hot(f, theirs.re); hot(g, re); hot(g, theirs.re);
  run('Object.defineProperty(RegExp.prototype, "sticky", { get() { return "replaced there"; }, configurable: true })');
  say('replaced there', f(theirs.re), f(re), g(theirs.re), g(re), hot(f, theirs.re), hot(g, re));
  const h = run('(s) => s.description'), i = run('(s) => { Object.defineProperty(Symbol.prototype, "description", { value: "fixed there" }); return s.description; }');
  say('symbols there', hot(h, Symbol('x')), i(Symbol('x')), h(Symbol('x')), ((s) => s.description)(Symbol('x')));
}

// prototypes that die young, each with a built-in getter of its own, whose places others take
{
  const flags = Object.getOwnPropertyDescriptor(RegExp.prototype, 'source').get, tag = Object.getOwnPropertyDescriptor(Symbol.prototype, 'description').get, text = Object.prototype.toString;
  const f = (o) => o.got, wrong = safe(f), seen = {};
  for (let i = 0; i < 6000; i++) {
    const kind = (i >> 4) % 3, proto = Object.defineProperty(kind ? {} : /x/, 'got', { get: [flags, text, tag][kind] }), o = Object.create(proto), r = wrong(o);
    const own = Object.setPrototypeOf(/own/, proto), s = wrong(own), key = `${kind} ${r} ${s}`;
    seen[key] = (seen[key] || 0) + 1;
  }
  say('short lives', Object.entries(seen).map(([k, n]) => `${k} x${n}`).join(', '));
}

// a getter asks for what is so now: an answer is never kept
{
  const room = new ArrayBuffer(4, { maxByteLength: 8 }), f = (b) => `${b.byteLength} ${b.maxByteLength} ${b.resizable} ${b.detached}`, a = [hot(f, room)];
  room.resize(7); a.push(f(room));
  const moved = room.transfer(2); a.push(f(room), f(moved));
  const pattern = /one/g, g = (r) => `${r.source} ${r.flags}`; a.push(hot(g, pattern));
  pattern.compile('two', 'i'); a.push(g(pattern));
  const o = {}, p = (o) => o.__proto__ === null ? 'null' : o.__proto__ === Object.prototype ? 'object' : 'array'; a.push(hot(p, o));
  Object.setPrototypeOf(o, Array.prototype); a.push(p(o));
  say('now', a.join(', '));
}

// `caller` and `arguments` of functions, which have one getter for both
{
  const inner = new Function('w', 'const f = w.f; return [f.arguments && f.arguments.length, f.caller && f.caller.name, w.g.arguments].join("/");');
  const outer = new Function('inner', 'return function outer(w, n) { w.f = outer; return inner(w); }')(inner), top = new Function('outer', 'return function top(w, n) { return outer(w, n); }')(outer);
  const w = { g: inner, f: null }, idle = { f: top, g: top };
  say('of functions', hot(top, w, 7), inner(idle), hot(inner, idle), top(w, 8));
  const strict = safe((f) => f.arguments), mixed = safe((x) => x.caller);
  say('of functions', hot(strict, () => 1), hot(strict, class {}), hot(strict, outer));
  const all = [outer, () => 1, { caller: 'own' }, [1], /x/, class {}];
  let s = '';
  for (let i = 0; i < 3000; i++) { const r = mixed(all[i % all.length]); if (i >= 3000 - all.length) s += `${r},`; }
  say('of functions', s);
}

// built-in functions as getters that were not made for it
{
  class P { toString() { return 'p'; } }
  const give = (get) => Object.defineProperty(new P(), 'x', { get }), under = (get) => Object.create(Object.defineProperty(new P(), 'x', { get }));
  const f = safe((o) => o.x), list = [Object.prototype.toString, Function.prototype.call, Object.prototype.valueOf, Array.prototype.map, isNaN, Function.prototype.bind, Reflect.get, Promise.resolve, Symbol];
  say('others', list.map((g) => { const r = []; for (const o of [give(g), under(g)]) { const h = safe((o) => o.x); r.push(hot(h, o)); } return r.map((x) => (typeof x === 'symbol' ? 'symbol' : typeof x === 'function' ? 'function' : x)).join('/'); }).join(', '));
  say('others', hot(f, under(Object.prototype.toString)), f(re));
}

// names of all properties
{
  const names = (o) => Object.getOwnPropertyNames(o).join(), keys = (o) => Reflect.ownKeys(o).map(String).join();
  const both = (o) => `${hot(names, o)}|${hot(keys, o)}`;
  const s = Symbol('s');
  say('names', both({ a: 1, b: 2, c: 3 }), both({}), both({ b: 1, 2: 1, a: 1, 1: 1 }), both({ a: 1, [s]: 2 }), both([1, 2]), both({ get a() { return 1; }, set b(v) {} }));
  say('hidden', both(Object.defineProperty({ a: 1 }, 'h', { value: 1 })), both(class { static x = 1; }), both((class { m() {} }).prototype), both(Object.freeze({ z: 1, y: 2 })));
  const f = (o) => Object.getOwnPropertyNames(o), o = { a: 1, b: 2 };
  const r = hot(f, o);
  r.push('more');
  r[0] = 'other';
  Object.defineProperty(o, 'c', { value: 1, configurable: true });
  const late = f(o).join();
  delete o.c;
  delete o.a;
  say('late', r.join(), late, f(o).join(), f({ a: 1, b: 2 }).join());
  say('proxy', both(new Proxy({ a: 1, b: 2 }, { ownKeys: () => ['b', 'a', 'q'] })), hot(safe((x) => names(x)), null), hot(safe((x) => keys(x)), 1), hot(names, 'ab'));
}
console.log(out.join('\n'));
