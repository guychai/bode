'use strict';
// Functions without a frame that read and write variables of the function that calls them, and of those around both: which scope is whose has to be told apart.
const out = [];
const hot = (name, f, ...args) => { let r; for (let i = 0; i < 400; i++) r = f(...args); out.push(name + ' ' + JSON.stringify(r)); };

hot('sum', (n) => { let r = 0; const g = (x) => { r += x; }; for (let i = 0; i < n; i++) g(i); return r; }, 50);
hot('read', (n) => { let r = 0; const g = (x) => r + x; for (let i = 0; i < n; i++) r = g(i); return r; }, 50);
hot('made each time', (n) => { let r = 0; for (let i = 0; i < n; i++) { const g = (x) => { r += x + i; }; g(i); } return r; }, 50);
hot('over 32 bits', (n) => { let r = 2147483000; const g = (x) => { r += x; }; for (let i = 0; i < n; i++) g(i); return r; }, 80);
hot('below', (n) => { let r = -2147483000; const g = (x) => { r -= x; }; for (let i = 0; i < n; i++) g(i); return r; }, 80);
hot('halves', (n) => { let r = 0; const g = (x) => { r += x / 2; }; for (let i = 0; i < n; i++) g(i); return r; }, 33);
hot('texts', (n) => { let r = 0; const g = (x) => { r += x === 20 ? 'x' : x; }; for (let i = 0; i < n; i++) g(i); return r; }, 30);
hot('two', (n) => { let a = 0, b = 1; const f = () => { a = a + b | 0; }, g = () => { b = b + a | 0; }; for (let i = 0; i < n; i++) { f(); g(); if (i & 1) a++; } return [a, b]; }, 20);
hot('one in the other', (n) => { let a = 0; const f = () => { a++; }, g = () => { f(); a += 2; f(); return a; }; let s = 0; for (let i = 0; i < n; i++) s += g() + a; return s; }, 20);
hot('scope of its own', (n) => { let a = 0; const f = (x) => { let k = x; const h = () => { k++; a++; }; h(); h(); return k; }; let s = 0; for (let i = 0; i < n; i++) s += f(i) + a; return [s, a]; }, 20);

// each round of the loop has its own variable, which functions keep
hot('rounds', (n) => { const all = []; let t = 0; for (let i = 0, k = 0; i < n; i++) { const up = () => { k++; t += k; }; up(); all.push(() => k); up(); } return [t, all.map((f) => f())]; }, 12);
hot('counter kept', (n) => { const all = []; let t = 0; for (let i = 0; i < n; i++) { const by = () => { i += 1; t += i; }; if (i % 3 === 0) by(); all.push(() => i); } return [t, all.map((f) => f())]; }, 20);
hot('blocks', (n) => { let t = 0; for (let i = 0; i < n; i++) { let a = i; { let a = 2 * i; const g = () => { a++; t += a; }; g(); g(); } const h = () => { a += 5; t += a; }; h(); t += a; } return t; }, 20);

// several scopes made by the same function: a function of one is called where another one's variables are at hand
const scanner = (text) => {
  let at = 0, line = 1, last = null;
  const peek = () => (at < text.length ? text.charCodeAt(at) : -1);
  const next = () => { const c = peek(); at++; if (c === 10) line++; return c; };
  const skip = () => { while (peek() === 32) next(); };
  const word = () => { skip(); const from = at; while (peek() > 32) next(); return text.slice(from, at); };
  return { word, next, peek, skip, link(o) { last = o; }, both() { const a = word(); const b = last ? last.word() : ''; return a + '/' + b + '@' + at; }, get at() { return at; }, get line() { return line; } };
};
const scan = (a, b) => {
  const s = scanner(a), t = scanner(b), r = [];
  s.link(t); t.link(s);
  for (let i = 0; i < 7; i++) { r.push(s.both()); r.push(t.both()); s.next(); t.skip(); }
  return r.join(' ') + s.at + ',' + t.at + ',' + s.line + ',' + t.line;
};
hot('scanners', scan, 'one two  three\nfour five six seven', 'a bb ccc\n dddd  eeeee f g');

const cells = () => { let v = 0; return { up: (o) => { v++; if (o) o.up(null); v++; return v; }, get: () => v, mix: (o, n) => { for (let i = 0; i < n; i++) { v += 1; o.up(null); v += o.get(); } return v; } }; };
hot('others', () => { const a = cells(), b = cells(); let s = 0; for (let i = 0; i < 5; i++) { s += a.up(b) + b.up(a) + a.up(a); s += a.get() - b.get(); s += a.mix(b, 2) + b.mix(b, 1) % 1000; } return [s, a.get(), b.get()]; });

const deep = (n, f) => { let mine = n; const add = () => { mine += 10; return mine; }; if (n === 0) return f ? f() + add() : add(); const r = deep(n - 1, n & 1 ? add : f); return r + (f ? f() : 0) + mine; };
hot('recursion', deep, 6, null);
const swap = () => { let a = 0; let f = () => { a++; }; const g = f; for (let i = 0; i < 30; i++) { if (i === 11) { let a = 100; f = () => { a--; }; } if (i === 21) f = g; f(); } return a; };
hot('another one', swap);
hot('for each', (n) => { const l = Array.from({ length: n }, (_, i) => i); let a = 0, b = 0; l.forEach((x) => { a += x; if (x & 1) b++; }); l.map((x) => { a -= b; return x; }); return [a, b, l.reduce((s, x) => { b += s & 1; return s + x; }, 0)]; }, 40);
let top = 0; const tick = () => ++top; const ticks = (n) => { let s = 0; for (let i = 0; i < n; i++) { s += tick(); top += 2; s ^= top; } return s; };
hot('outermost', () => { top = 0; return ticks(40); });
hot('thrown', () => { let a = 0; const f = (x) => { a += x; if (a > 100) throw a; a += 1; }; let i = 0; try { for (;; i++) f(i); } catch (e) { return [e, a, i]; } });
hot('own arguments', (a, b) => { const f = () => { a += b; b++; }; for (let i = 0; i < 9; i++) f(); return [a, b]; }, 1, 2);
hot('not yet', () => { const r = []; for (let k = 0; k < 3; k++) { try { const f = () => { late += 1; return late; }; if (k !== 1) r.push(f()); let late = k; r.push(f(), f(), late); } catch (e) { r.push(e.message); } } return r; });
function* some(n) { let a = 0; const f = () => { a += 3; return a; }; for (let i = 0; i < n; i++) { yield f(); a++; } return a; }
hot('generators', () => [...some(6)]);
console.log(out.join('\n'));
