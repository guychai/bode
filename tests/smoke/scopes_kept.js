// A round of a loop has variables of its own once a function keeps them, in whatever scope the function is made and however the code got there, also when all of it is hot.
'use strict';
const out = (name, v) => console.log(name, JSON.stringify(v));
const ask = (list) => list.map((f) => f());
const hot = (f, ...a) => { let r; for (let i = 0; i < 3000; i++) r = f(...a); return r; };

// in the scope of the round, and in one or two below it
function plain(n) { const l = []; for (let i = 0; i < n; i++) l.push(() => i); return l; }
function below(n) { const l = []; for (let i = 0; i < n; i++) { const a = i * 2; l.push(() => a); } return l; }
function both(n) { const l = []; for (let i = 0; i < n; i++) { const a = i * 2; { let b = a + 1; l.push(() => [i, a, b]); b++; } } return l; }
function inner(n) { const l = []; for (let i = 0; i < n; i++) { for (let j = 0; j < 2; j++) { const c = i * 10 + j; l.push(() => [i, j, c]); } } return l; }
// a function within a function: the scopes of the outer one are kept already
function within(n) { const l = []; for (let i = 0; i < n; i++) { const make = (k) => { const m = k + 1; return () => [i, k, m]; }; l.push(make(i * 3)); } return l; }
// only some rounds keep their variables, and the loop changes them
function some(n) { const l = []; for (let i = 0; i < n; i++) { if (i % 2) l.push(() => i); if (i % 3 === 0) i++; } return l; }
function change(n) { const l = []; for (let i = 0; i < n; i++) { l.push(() => i++); l.push(() => i); } return l; }
// made with no variable of the round, or only by what calls it
function callee(k, l) { l.push(() => k); k++; }
function called(n) { const l = []; for (let i = 0; i < n; i++) { callee(i, l); l.push(() => 7); } return l; }
// methods, classes, getters
function methods(n) { const l = []; for (let i = 0; i < n; i++) { const o = { get a() { return i; }, b() { return i + 1; } }; l.push(() => [o.a, o.b()]); } return l; }
function classes(n) { const l = []; for (let i = 0; i < n; i++) { class C { #x = i; x() { return this.#x; } static y = () => i; } l.push(() => [new C().x(), C.y()]); } return l; }
// leaving a scope by an error, `break` and `continue`
function errors(n) { const l = []; for (let i = 0; i < n; i++) { try { const a = i; l.push(() => a); if (i % 2) throw i; } catch (e) { const b = e; l.push(() => [b, i]); continue; } finally { const c = -i; l.push(() => c); } } return l; }
function breaks(n) { const l = []; a: for (let i = 0; i < n; i++) { for (let j = 0; ; j++) { const c = j; l.push(() => [i, c]); if (j > 1) continue a; if (i === 3) break a; } } return l; }
for (const f of [plain, below, both, inner, within, some, change, called, methods, classes, errors, breaks]) { const first = ask(f(5)), last = ask(hot(f, 5)); out(f.name, last); if (JSON.stringify(first) !== JSON.stringify(last)) out(`${f.name}, at first`, first); }

// one long loop, whose code is entered in the middle
{
  const l = [];
  for (let i = 0; i < 20000; i++) { const a = i & 1023; if (i % 4000 === 0) l.push(() => [i, a]); else (() => a)(); }
  out('long', ask(l));
}
// generators and async functions go on in the middle of a round
function* gen(n) { for (let i = 0; i < n; i++) { const a = i * 2; yield () => [i, a]; yield () => i; } }
out('generator', ask(hot(() => [...gen(3)])));
async function waits(n) { const l = []; for (let i = 0; i < n; i++) { const a = i * 2; await null; l.push(() => [i, a]); } return l; }
// what `eval` makes, and functions made there, keep the round too
const sloppy = new Function('n', 'const l = []; for (let i = 0; i < n; i++) { const a = i + 1; l.push(eval("() => [i, a]")); eval("{ let b = i * 5; l.push(() => [b, i]); }"); } return l;');
const loose = new Function('n', 'const l = []; for (let i = 0; i < n; i++) { with ({ w: i }) { l.push(() => [w, i]); } } return l;');
out('eval', ask(hot(sloppy, 3)));
out('with', ask(hot(loose, 3)));
// functions made where `eval` runs, by code that is hot itself
out('hot in eval', ask(new Function('const l = []; for (let i = 0; i < 3; i++) eval("for (let k = 0; k < 4000; k++) { const c = k; const f = () => [i, c]; if (k % 2000 === 0) l.push(f); }"); return l;')()));
(async () => { let l; for (let i = 0; i < 1500; i++) l = await waits(3); out('async', ask(l)); })();
