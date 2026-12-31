// `out += x` in hot code, where `out` is a variable that several functions share: the text grows in its place only as long as nobody else has it. Whatever any function reads
// from the variable has to stay as it was.
const assert = require('assert');
const src = 'The <b>quick</b> & "brown" fox \u{1F600} jumps over it, and '.repeat(4);
let kept = [];
const take = () => { const s = kept.join('|'); kept = []; return s; };
const same = (got, want, what) => { if (got !== want || got.length !== want.length) assert.fail(`${what}: ${JSON.stringify(got)} is not ${JSON.stringify(want)}`); };
var top = '';

const ways = {
  buffer(t) { let out = ''; const push = (s) => { out += s; }; for (let i = 0; i < 40; i++) { push(t[i]); push('<'); push(i); } return out; },
  read(t) { let out = ''; const push = (s) => { out += s; }, get = () => out; for (let i = 0; i < 40; i++) { push(t[i]); push('ab'); if (i % 5 === 2) kept.push(get()); push('-'); } return take() + get(); },
  readHere(t) { let out = ''; const push = (s) => { out += s; }; for (let i = 0; i < 40; i++) { push(t[i]); push('ab'); const was = out; push('-'); if (i % 7 === 3) kept.push(was); } return take() + out; },
  getter(t) { let out = 'x'; const o = { get text() { return out; }, set text(s) { out = s; }, add(s) { out += s; return this; } }; for (let i = 0; i < 40; i++) { o.add(t[i]).add('+'); if (i % 4 === 1) kept.push(o.text); if (i % 9 === 8) o.text = o.text; o.add('.'); } return take() + o.text; },
  result(t) { let out = ''; const push = (s) => (out += s); for (let i = 0; i < 40; i++) { const a = push(t[i]); push('b'); kept.push(a); push('c'); } return take() + out; },
  arrows(t) { let out = ''; const l = [...t.slice(0, 30)]; l.forEach((c) => out += c); l.forEach((c) => out += c + 'x'); const all = l.map((c) => out += c); kept.push(all[3], all.at(-1)); l.forEach((c, i) => { kept.push(((s) => out += s)(i)); ((s) => out += s)('ab'); ((s) => (out = out + s))('c'); }); for (const s of ['', 'y']) { const f = (x) => out += x; f('n'); const a = f(s); f('m'); f(''); f('o'); kept.push(a, out); f('p'); } return take() + out; },
  two(t) { let a = '', b = 'b'; const f = (s) => { a += s; b += s; }, turn = () => { const c = a; a = b; b = c; }, copy = () => { a = b; }; for (let i = 0; i < 40; i++) { f(t[i]); f('xy'); if (i % 8 === 5) turn(); if (i % 13 === 12) copy(); f('z'); } return a + '|' + b; },
  add(t) { let a = '', b = 'b'; const f = (s) => { a += s; }, g = () => { b += a; }, h = () => { a = a + b; }; for (let i = 0; i < 12; i++) { f(t[i]); g(); f('n'); if (i % 4 === 3) h(); f('m'); } return a + '|' + b; },
  asGiven(t) { let out = ''; const f = (s) => { out = ''; out += s; out += '!'; out += s; kept.push(s, out); }; for (let i = 0; i < 20; i++) { const s = t.slice(i, i + 30) + i; f(s); f(s + s); } return take(); },
  looks(t) { let out = ''; const f = (s) => { if (out) out += ','; if (out.length > 50) out += '!'; if (out === 'T') out += '?'; if (typeof out !== 'string') return; out += s; }; for (let i = 0; i < 40; i++) f(t[i]); return out + out.length; },
  sums(t) { let out = ''; const q = '"'; const f = (k, v) => { out += k + '=' + q + v + q; out = out + ' '; out = out + (k + v); }; for (let i = 0; i < 20; i++) { f(t[i], i); if (i % 6 === 1) kept.push(out); f('a', t.slice(i, i + 4)); } return take() + out; },
  talks(t) { let out = ''; const o = { toString() { out += '['; kept.push(out); return ']'; } }; const f = (s) => { out += s; }; for (let i = 0; i < 20; i++) { f(t[i]); f(o); f('e'); out += o; } return take() + out; },
  args(t) { let out = ''; const f = (s) => { out += s; return s; }, both = (a, b, c) => { kept.push(a, c); }; for (let i = 0; i < 20; i++) { f(t[i]); both(out, f('12'), out); f('3'); both(out, (out += 'q', 1), [out, f('w')].join()); } return take() + out; },
  copies(t) { const fs = []; for (let i = 0, s = 'x'; i < 12; i++, s += i) { fs.push(() => s, () => { s += t[i]; }); s += 'u'; s += 'v'; } for (let k = 0; k < 5; k++) for (let i = 1; i < fs.length; i += 2) { fs[i](); if (k === 2) kept.push(fs[i - 1]()); } for (let i = 0; i < fs.length; i += 2) kept.push(fs[i]()); return take(); },
  deep(t) { let out = ''; const f = (n) => { out += '('; if (n > 0) { f(n - 1); const was = out; f(n - 2); kept.push(was); } out += ')'; }; f(5); return take() + out; },
  instances(t) { const make = (b) => { let out = b; return { add(s) { out += s; }, text: () => out }; }; const all = [make(''), make(t), make('c')]; for (let i = 0; i < 60; i++) { all[i % 3].add(t[i]); all[(i + 1) % 3].add(i % 7 === 0 ? all[i % 3].text() : 'z'); } return all.map((a) => a.text()).join('|'); },
  callbacks(t) { let out = ''; [...t.slice(0, 40)].forEach((c, i) => { out += c; out += '_'; if (i % 6 === 0) kept.push(out); }); t.replace(/[a-e]/g, (c) => { out += c; kept.length < 20 && kept.push(out); return c; }); return take() + out; },
  long(t) { let out = ''; const f = (s) => { out += s; }; for (let i = 0; i < 60; i++) { f(t); f('.'); if (i % 20 === 9) kept.push(out); f(t.slice(i)); } return take() + out; },
  keys(t) { let out = ''; const o = {}, m = new Map(), f = (s) => { out += s; }; for (let i = 0; i < 40; i++) { f(t[i]); f('k'); if (i % 5 === 0) { o[out] = i; m.set(out, i); } f('l'); } return JSON.stringify(o) + JSON.stringify([...m]); },
  numbers(t) { let n = 0; const f = (s) => { n += s; }; for (let i = 0; i < 9; i++) f(i); f('s'); f(1.5); f(null); f(true); f(undefined); f(''); return n; },
  caught(t) { let out = ''; const bad = { toString() { throw new Error('no'); } }, f = (s) => { out += s; }; for (let i = 0; i < 12; i++) { f(t[i]); try { f(bad); } catch { kept.push(out); } f('c'); } return take() + out; },
  tops(t) { top = ''; const f = (s) => { top += s; }; for (let i = 0; i < 20; i++) { f(t[i]); f('t'); if (i % 4 === 0) kept.push(top); f('u'); } return take() + top; },
  mapped: Function('t', 'var all = []; function f(out) { var g = function(s) { out += s; }; for (var i = 0; i < 20; i++) { g(t[i]); g("ab"); if (i % 3 === 0) all.push(arguments[0]); g("c"); } return out; } var r = f("x"); return all.join("|") + r;'),
  evals: Function('t', 'var all = [], out = ""; function g(s) { out += s; } for (var i = 0; i < 20; i++) { g(t[i]); g("ab"); if (i % 3 === 0) all.push(eval("out")); g("c"); } return all.join("|") + out;'),
};
const steps = (t) => { let out = ''; const f = (s) => { out += s; }; const g = (function* () { for (let i = 0; i < 20; i++) { f(t[i]); f('ab'); yield out; f('c'); } })(); for (const s of g) { f('d'); kept.push(s); } return take() + out; };
ways.steps = steps;

const want = {};
for (const k in ways) want[k] = ways[k](src);
// what the first round gives is right: the same with an array instead
const plain = (() => { const l = []; for (let i = 0; i < 40; i++) l.push(src[i], '<', String(i)); return l.join(''); })();
same(want.buffer, plain, 'buffer');
let some = [];
for (const k in ways) for (let i = 0; i < 600; i++) { const got = ways[k](src); if (i % 50 === 0) some.push([k, got]); if (got !== want[k]) same(got, want[k], `${k}, round ${i}`); }
for (const [k, got] of some) same(got, want[k], `${k} later`);
// functions that run in turn, so that one of them goes on in the interpreter while others are warm
for (let i = 0; i < 40; i++) {
  let out = ''; const push = (s) => { out += s; };
  const cold = Function('push', 'get', 'n', 'const all = []; for (let i = 0; i < n; i++) { push("a" + i); push("bc"); const was = get(); push("d"); all.push(was); } return all.join("|") + get();');
  const l = []; let w = ''; for (let k = 0; k < 9; k++) { l.push(w + 'a' + k + 'bc'); w += 'a' + k + 'bcd'; }
  same(cold(push, () => out, 9), l.join('|') + w, 'cold');
}
const waits = async (t) => { let out = ''; const f = (s) => { out += s; }, all = []; for (let i = 0; i < 20; i++) { f(t[i]); f('ab'); all.push(out); await i; f('c'); } return all.join('|') + out; };
(async () => {
  const w = await waits(src);
  for (let i = 0; i < 300; i++) for (const got of await Promise.all([waits(src), waits(src)])) same(got, w, 'async');
  console.log('ok');
})();
