// Variables that functions share with the one around them, where a scope for them is only made with such a function (src/late.blood): what is written later,
// not yet given a value, made in a loop or by way of a class has to stay one variable for all.
const out = [], say = (what, f) => { let r; try { r = f(); } catch (e) { r = `${e.name}: ${e.message}`; } out.push(`${what}: ${typeof r === 'function' ? 'function' : JSON.stringify(r)}`); };
const all = {
  'kept, on a condition': (n) => { const f = (a, b) => { const c = a + b; if (n > 5) return () => [a, b, c]; return c; }; return n > 5 ? f(n, 1)() : f(n, 1); },
  'written later': () => { let a = 1; const f = () => a; a = 2; return f(); },
  'written before, twice': (n) => { let a = 1; if (n & 1) a = 2; a++; const f = () => a; return f(); },
  'written in the function itself': () => { let a = 1; const f = () => { a++; return a; }; f(); return [a, f(), a]; },
  'written by another function': () => { let a = 1; const f = () => a, g = () => { a = 5; }; g(); return [a, f()]; },
  'written by a function in a function': () => { let a = 1; const g = () => () => { [a] = [7]; }; const f = () => a; g()(); return [a, f()]; },
  'written by a loop in a function': () => { let a = 1; const g = () => { for (a of [3, 4]); }; const f = () => a; g(); return [a, f()]; },
  'written in parentheses': () => { let a = 1; const f = () => a; (a) = 3; return f(); },
  'written by a pattern': () => { let a = 1, b = 2; const f = () => [a, b]; ({ p: a, q: [b = 9] } = { p: 4, q: [] }); return f(); },
  'the name in its own value': () => { let f = (n) => (n ? f(n - 1) + 1 : 0); return f(3); },
  'called before it has a value': () => { const f = () => a; const r = f(); const a = 1; return [r, a]; },
  'typeof before it has a value': () => { const f = () => typeof a; f(); let a; return a; },
  'let without a value': () => { let a; const f = () => a; return [f() === undefined, typeof a]; },
  'declared after a function declaration': () => { const r = f(1); var a = 3; const b = 4; function f(x) { return x ? typeof a : [a, b]; } return [r, f(0)]; },
  'function declarations that use each other': () => { function odd(n) { return n === 0 ? false : even(n - 1); } function even(n) { return n === 0 ? true : odd(n - 1); } return [odd(7), even(7)]; },
  'a loop, one for all': () => { const l = []; let a = 0; for (let i = 0; i < 3; i++) { a += i; l.push(() => a); } return l.map((f) => f()); },
  'a loop, each its own': () => { const l = []; for (let i = 0; i < 3; i++) { const x = i * 2; l.push(() => [x, i]); } return l.map((f) => f()); },
  'a loop, its head': () => { const l = []; for (let i = 0, f = () => i; i < 3; i++) l.push(f, () => i); return l.map((f) => f()); },
  'for of': (n) => { const l = []; for (const [a, b = a] of [[1, 2], [3]]) { if (n > 2) l.push(() => a + b); } return l.map((f) => f()); },
  'for of, its right side': () => { const l = []; for (const a of [() => a]) l.push(a); return l[0](); },
  'for in with var': () => { const l = []; for (var k in { a: 1, b: 2 }) l.push(() => k); return l.map((f) => f()); },
  'while, a var in it': () => { const l = []; let i = 0; while (i++ < 3) { var v = i; l.push(() => v); } return l.map((f) => f()); },
  'a case entered past a declaration': (n) => { switch (n % 2 + 1) { case 0: let a = 1; break; case 1: return (() => a)(); default: a = 2; return 'not here'; } },
  'switch': (n) => { let r; switch (n % 3) { case 0: { const a = n; r = () => a; break; } case 1: { const b = -n; r = () => b; } } return r ? r() : 'none'; },
  'catch': () => { let f; try { throw 4; } catch (e) { f = () => e; e = 5; } return f(); },
  'catch, not written': (n) => { try { if (n < 3) throw { p: n }; return 'none'; } catch ({ p }) { return (() => p)(); } },
  'catch with a var of its name': () => { let f; try { throw 4; } catch (e) { var e = 6; f = () => e; } return [f(), e]; },
  'finally': () => { let a = 1, f; try { f = () => a; return f; } finally { a = 2; out.push(`finally ${f()}`); } },
  'a default that uses others': () => ((a, b = () => a, c = b()) => { a = 9; return [a, b(), c]; })(1),
  'a default that is too early': () => ((a = () => b, b = 2) => [a(), b])(),
  'a var with the name of a parameter': () => ((a, f = () => a) => { var a; const before = a; a = 2; return [before, a, f()]; })(1),
  'arguments that follow a parameter': function (n) { return (function (a) { arguments[0] = 7; return [a, (() => a)(), (() => arguments[0])()]; })(n); },
  'arguments read beside it': function (n) { return (function (a) { const f = () => a; return [arguments[0], f(), arguments.length]; })(n, 2); },
  'a function by its own name': () => (function f(n) { return n ? (() => f(n - 1))() : 'end'; })(2),
  'a class that uses it': () => { let a = 1; const o = new (class { m() { return a; } static s = () => a; }); const r = [o.m()]; a = 2; r.push(o.m(), o.constructor.s()); return r; },
  'a class by its name': () => { class A { m() { return A.name; } } const f = () => new A().m(); return f(); },
  'methods and accessors': (n) => { const a = n & 1, b = a + 1; const o = { m() { return a; }, get p() { return b; }, set p(x) { this.q = x + a; } }; o.p = 3; return [o.m(), o.p, o.q]; },
  'a generator': () => { const g = function* (a) { const b = yield a; const f = () => a + b; yield f; yield f(); }; const i = g(1); return [i.next().value, i.next(5).value(), i.next().value]; },
  'two scopes in one': (n) => { const a = n; { const b = a + 1; { const c = b + 1; if (c > 2) return (() => [a, b, c])(); } } return 'none'; },
  'hidden by another of its name': () => { const a = 1, l = []; { const a = 2; l.push(() => a); } l.push(() => a); { let a = 3; l.push(() => a); a = 4; } return l.map((f) => f()); },
  'in a function in a function': () => { const a = 1; const f = () => { const b = a + 1; return () => { const c = b + 1; return () => [a, b, c]; }; }; return f()()(); },
  'kept by many': () => { const a = { v: 1 }; const l = [1, 2, 3].map((x) => () => (a.v += x)); l.forEach((f) => f()); return a.v; },
  'this and new.target': function () { return new (function F() { const a = 1; this.b = 2; this.r = (() => [a, this.b, new.target === F])(); })().r; },
  'eval': () => { let a = 1; const f = () => a; eval('a = 2'); return [a, f(), eval('(() => a)()')]; },
  'an unused name inside': () => { { let a = 1; a++; } const a = 5; return (() => a)(); },
};
// Only functions that may not be made each time are looked at: on a condition of any kind, or behind an early end.
Object.assign(all, {
  'seldom, written later': (n) => { let a = n, f; if (n & 1) f = () => a; a++; return f ? [a, f()] : a; },
  'seldom, written in the function itself': (n) => { let a = n, f; if (n & 1) f = () => ++a; return f ? [f(), a, f()] : a; },
  'seldom, written by another function': (n) => { let a = n; const g = n & 1 ? () => { a = -1; } : null, f = n & 1 ? () => a : () => 0; g?.(); return [a, f()]; },
  'seldom, written by a function in a function': (n) => { let a = n; if (n & 1) { const g = () => () => { ({ a } = { a: 7 }); }; g()(); } return [a, n & 2 && (() => a)()]; },
  'seldom, before it has a value': (n) => { let f; if (n & 1) f = () => a; try { f?.(); } catch (e) { return e.name; } const a = n; return f ? f() : a; },
  'behind a return': (n) => { const a = n, b = n + 1; if (n & 1) return 'odd'; return (() => [a, b])(); },
  'behind a return, written': (n) => { let a = n; if (n & 1) return 'odd'; const f = () => a; a = 9; return f(); },
  'behind a throw': (n) => { const a = n; if (n & 1) throw new Error(`odd ${a}`); return (() => a)(); },
  'behind a continue': (n) => { const l = []; for (let i = 0; i < 5; i++) { const x = i * n; if (i & 1) continue; l.push(() => [x, i]); } return l.map((f) => f()); },
  'behind a break with a name': (n) => { const l = []; out: for (let i = 0; i < 4; i++) { const x = i; for (;;) { if (x + n > 6) break out; break; } l.push(() => x); } return l.map((f) => f()); },
  'behind and, or, ??': (n) => { const a = n, b = n & 1; const f = b && (() => a), g = b || (() => -a), h = (b ? a : null) ?? (() => 'h' + a); return [f, g, h].map((x) => (typeof x === 'function' ? x() : x)); },
  'on both sides of ?:': (n) => { const a = n, b = a * 2; return (n & 1 ? () => a : n & 2 ? () => b : () => [a, b])(); },
  'on more conditions than a block may have': (n) => { const a = n; if (n === 1) return (() => a)(); if (n === 2) return (() => a + 1)(); if (n === 3) return (() => a + 2)(); if (n === 4) return (() => a + 3)(); return (() => a + 4)(); },
  'two on one condition': (n) => { const o = { v: n }; if (n & 1) { const l = [() => o, () => o]; return l[0]() === l[1](); } return 'none'; },
  'seldom in a case': (n) => { const a = n; switch (n % 3) { case 0: return (() => a)(); case 1: { const b = a + 1; if (b & 4) return (() => [a, b])(); } } return 'none'; },
  'seldom in catch': (n) => { const a = n; try { if (n & 1) throw a; return 'none'; } catch (e) { return (() => [a, e])(); } },
  'seldom, one for all rounds': (n) => { const l = []; let a = 0; for (let i = 0; i < 4; i++) { a += i; if (i & n) l.push(() => a); } return l.map((f) => f()); },
  'seldom, and a class too': (n) => { let a = n; const C = class { get() { return a; } }; if (n & 1) { const f = () => a; a = 5; return [f(), new C().get()]; } return new C().get(); },
  'a function declaration on a condition': (n) => { let a = n; if (n & 1) { function f() { return a; } a = 8; return f(); } return typeof f; },
  'tried as a pattern first': (n) => { const a = n; const o = ({ x: n & 1 ? () => a : 0 }, (n & 1 ? () => a : () => -a)); return o(); },
});
// (sloppy, as this file is: functions in blocks are variables of the function around as well)
all['a function in a block'] = () => { const r = [typeof g]; { r.push(g()); function g() { return 1; } } r.push((() => g())()); return r; };
for (const name in all) { const f = all[name]; for (let i = 0; i < 400; i++) { if (i < 8 || i === 399) say(name, () => f(i)); else try { f(i); out.length = Math.min(out.length, 1e5); } catch {} } }
console.log([...new Set(out)].join('\n'));
(async () => {
  const wait = async (a, n) => { const b = await a; if (n) return (() => [a, b])(); await null; return b; };
  console.log(JSON.stringify([await wait(1, true), await wait(2, false)]));
  // what a function does not use, it does not keep either, and what others do is its own
  const fns = (() => { const big = { v: 1 }, small = 2; return [() => big, () => small]; })();
  console.log(fns[0]().v, fns[1]());
})();
