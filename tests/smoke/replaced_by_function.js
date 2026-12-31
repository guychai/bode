// `replace` and `replaceAll` with a function, called often: the same as before, whatever is changed around it meanwhile
'use strict';
const assert = require('assert');
const S = String.prototype, R = RegExp.prototype;
const run = (f, n = 150) => { let r; for (let i = 0; i < n; i++) r = f(i); return r; };
const slow = (s, by, f, all) => { // as the standard says it, for patterns without names
  const found = [];
  if (typeof by === 'string') { for (let p = s.indexOf(by); p >= 0 && p <= s.length; p = s.indexOf(by, p + Math.max(by.length, 1))) { found.push([p, by]); if (!all || p === s.length) break; } } else {
    const g = by.global;
    if (g) by.lastIndex = 0;
    for (let m; (m = by.exec(s)) !== null;) { found.push([m.index, ...m]); if (!g) break; if (m[0] === '') by.lastIndex += by.unicode && s.codePointAt(by.lastIndex) > 65535 ? 2 : 1; }
  }
  let r = '', p = 0;
  for (const [at, ...m] of found) { r += s.slice(p, at) + String(f(...m, at, s)); p = at + m[0].length; }
  return r + s.slice(p);
};

// all kinds of patterns, texts and callbacks
const TEXTS = ['', 'a', 'a<b>&c', 'plain', 'some-long-name', 'x'.repeat(70) + '-a-b', 'é<ü>&\u{1F600}<', '\u{1F600}\u{1F600}', 'aaa', 'Hello {{name}}, you are {{age}}'];
const PATTERNS = [/[&<>]/g, /[&<>]/, /-([a-z])/g, /-([a-z])?(e)?/g, /(\w)(\w)|(-)/g, /(a)|(b)|(c)|(d)/g, /x*/g, /(?:)/g, /(?:)/gu, /a/y, /a/gy, /\{\{(\w+)\}\}/g, /$/, /(?<=(a))b/g, 'a', '-', '', 'nowhere', '<b>'];
const CALLBACKS = [(m) => '[' + m + ']', (m, a) => a, (...l) => l.slice(0, -1).join('|'), (m, a, b, c, d) => typeof a + typeof b + typeof c + typeof d, () => '', () => 7.5, () => null, () => undefined, () => ({ toString: () => 'o', valueOf: () => 'v' }), () => [1, 2],
  function () { return arguments.length + typeof this; }, () => '$&$1$$'];
for (const by of PATTERNS) for (const f of CALLBACKS) for (const s of TEXTS) {
  const one = () => s.replace(by, f), all = () => s.replaceAll(by, f), g = typeof by === 'string' || by.global;
  if (typeof by !== 'string') by.lastIndex = 0;
  const expected = slow(s, by, f, false);
  if (typeof by !== 'string') by.lastIndex = 0;
  assert.strictEqual(run(() => { if (typeof by !== 'string') by.lastIndex = 0; return one(); }, 12), expected);
  if (g) assert.strictEqual(run(all, 12), slow(s, by, f, true)); else assert.throws(all, TypeError);
}

const esc = (s) => s.replace(/[&<>]/g, (c) => c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;');
const camel = (s) => s.replace(/-([a-z])/g, (m, c) => c.toUpperCase());
const text = (s) => s.replace('b', (m, at, of) => at + of + this);
const every = (s) => s.replaceAll('b', (m) => m + '!');
const check = () => {
  assert.strictEqual(run(() => esc('a<b>&c')), 'a&lt;b&gt;&amp;c');
  assert.strictEqual(run(() => esc('nothing')), 'nothing');
  assert.strictEqual(run(() => camel('some-long-name')), 'someLongName');
  assert.strictEqual(run(() => text('abc')), 'a1abc[object Object]c');
  assert.strictEqual(run(() => every('abcb')), 'ab!cb!');
};
check();

// a callback that calls the same again, changes lastIndex, or the text of the variable it came from
assert.strictEqual(run(() => 'a<b<c'.replace(/</g, (m, at) => esc('<' + at))), 'a&lt;1b&lt;3c');
{
  const re = /b/g;
  assert.strictEqual(run(() => 'abab'.replace(re, () => { re.lastIndex = 9; return String(re.lastIndex); })), 'a9a9');
  re.lastIndex = 5;
  assert.strictEqual('abab'.replace(re, () => 'x'), 'axax');
  assert.strictEqual(re.lastIndex, 0);
  const sticky = /a/y;
  assert.deepStrictEqual([0, 1, 2, 3].map(() => 'aab'.replace(sticky, () => sticky.lastIndex)), ['1ab', 'a2b', 'aab', '1ab']);
  let v = 'a.b.c';
  assert.strictEqual(run(() => { v = 'a.b.c'; return v.replace(/\./g, () => { v += '!'; return v; }); }), 'aa.b.c!ba.b.c!!c');
}
// what RegExp keeps of the last match, which is found before the first call
assert.strictEqual(run(() => 'k1 k2 k3'.replace(/k(\d)/g, () => RegExp.$1 + RegExp.lastMatch)), '3k3 3k3 3k3');
// names, and more groups than there is a short way for
assert.strictEqual(run(() => 'a1b2'.replace(/(?<l>[a-z])(?<d>\d)/g, (m, l, d, at, s, g) => g.d + g.l + at)), '1a02b2');
assert.strictEqual(run(() => 'abcde'.replace(/(.)(.)(.)(.)(.)/g, (m, a, b, c, d, e) => e + d + c + b + a)), 'edcba');
// other receivers
assert.strictEqual(run(() => S.replace.call(12321, '2', (m, at, s) => typeof s + at)), '1string1321');
assert.strictEqual(run(() => S.replace.call({ toString: () => 'x-y' }, /-/g, () => '+')), 'x+y');
assert.throws(() => S.replace.call(null, /a/, () => ''), TypeError);
assert.throws(() => 'a'.replace(/a/g, class {}), TypeError);
assert.throws(() => run(() => 'a'.replace(/a/g, () => Symbol('s'))), { name: 'TypeError', message: 'Cannot convert a Symbol value to a string' });

// errors: where they come from, and nothing in between
const failing = (s) => s.replace(/b/g, function thrower(m) { if (m === 'b' && s.length > 3) throw new Error('mine'); return m; });
run(() => failing('abc'));
try { failing('abcd'); assert.fail(); } catch (e) {
  const lines = e.stack.split('\n').slice(1, 4).map((l) => l.trim().replace(/ \(.*/, ''));
  assert.deepStrictEqual(lines, ['at thrower', 'at String.replace', 'at failing']);
}
const failingNames = (s) => s.replace(/(?<x>b)/g, function thrower(m) { if (s.length > 3) throw new Error('mine'); return m; });
run(() => failingNames('abc'));
try { failingNames('abcd'); assert.fail(); } catch (e) {
  assert.deepStrictEqual(e.stack.split('\n').slice(1, 4).map((l) => l.trim().replace(/ \(.*/, '')), ['at thrower', 'at String.replace', 'at failingNames']);
}

// what it relies on, changed after the code is warm and put back, twice
const own = (o, k, d, f) => { const was = Object.getOwnPropertyDescriptor(o, k); Object.defineProperty(o, k, { configurable: true, ...d }); try { f(); } finally { if (was) Object.defineProperty(o, k, was); else delete o[k]; } };
for (let turn = 0; turn < 2; turn++) {
  own(S, 'slice', { value: () => 'WRONG', writable: true }, check);
  own(S, 'substring', { value: () => 'WRONG', writable: true }, check);
  own(Array.prototype, Symbol.iterator, { value: () => { throw new Error('no'); }, writable: true }, check);
  own(Object.prototype, 1, { set() { throw new Error('no'); }, get: () => 5 }, check);
  own(S, Symbol.replace, { value: () => 'WRONG', writable: true }, check);
  own(S, 'replace', { value: function (by, f) { return 'own ' + f('&') + this; }, writable: true }, () => assert.strictEqual(run(() => esc('a<')), 'own &amp;a<'));
  own(R, Symbol.replace, { value: function (s, f) { return 'symbol ' + f('<') + s; }, writable: true }, () => { assert.strictEqual(run(() => esc('a<')), 'symbol &lt;a<'); assert.strictEqual(text('abc'), 'a1abc[object Object]c'); });
  let asked = 0;
  const { exec } = R;
  own(R, 'exec', { value: function (s) { asked++; return exec.call(this, s); }, writable: true }, () => { assert.strictEqual(run(() => esc('a<b>'), 50), 'a&lt;b&gt;'); assert.strictEqual(asked, 150); });
  asked = 0;
  own(R, 'flags', { get() { asked++; return this.hasIndices ? 'dg' : 'g'; } }, () => { assert.strictEqual(run(() => esc('a<b>'), 50), 'a&lt;b&gt;'); assert.strictEqual(asked, 50); });
  own(R, 'flags', { get() { return ''; } }, () => assert.throws(() => 'a<'.replaceAll(/</g, () => ''), TypeError));
  own(R, 'global', { get() { asked++; return false; } }, () => assert.strictEqual(run(() => esc('<<'), 20), '&lt;<'));
  own(R, 'unicode', { get() { asked++; return true; } }, () => assert.strictEqual(run(() => '\u{1F600}'.replace(/(?:)/g, () => '-'), 20), '-\u{1F600}-'));
  own(RegExp, Symbol.species, { get() { throw new Error('no'); } }, check);
  check();
}
// single patterns that are unlike others, at a place that is warm
{
  const at = (by, s = 'a-b-c') => s.replace(by, (m) => `<${m}>`), warm = () => assert.strictEqual(run(() => at(/-/g)), 'a<->b<->c');
  warm();
  const re = /-/g;
  re.exec = () => null;
  assert.strictEqual(at(re), 'a-b-c');
  const re2 = /-/g;
  re2[Symbol.replace] = () => 'mine';
  assert.strictEqual(at(re2), 'mine');
  class Sub extends RegExp { exec(s) { const m = super.exec(s); if (m) m[0] = 'sub'; return m; } }
  assert.strictEqual(at(new Sub('-', 'g')), 'a<sub>c');
  assert.strictEqual(at({ [Symbol.replace]: (s, f) => f(s) }), '<a-b-c>');
  assert.strictEqual(at({ toString: () => 'b' }), 'a-<b>-c');
  assert.strictEqual(at(undefined, 'x undefined'), 'x <undefined>');
  const frozen = Object.freeze(/-/g), odd = /-/;
  assert.throws(() => at(frozen), TypeError);
  let looked = 0;
  odd.lastIndex = { valueOf() { looked++; return 0; } };
  assert.strictEqual(at(odd), 'a<->b-c');
  assert.strictEqual(looked, 1);
  assert.strictEqual(at('-'), 'a<->b-c');
  assert.strictEqual(at(/-/g, new String('p-q')), 'p<->q');
  warm();
}
// as many matches as there is room for at once, and some more
for (const by of [/a/g, /(a)/g, /(a)|(b)/g, /(b)?(a)(c)?/g, 'a']) for (const n of [1, 15, 16, 20, 21, 22, 30, 31, 32, 33, 62, 63, 64, 65, 127, 128, 255, 256, 257]) {
  const s = '.a'.repeat(n), f = (...l) => l.slice(0, -1).join();
  assert.strictEqual(run(() => s.replaceAll(by, f), 12), slow(s, by, f, true));
}
// `lastIndex` that is no number is asked for its value by a pattern that is not global, each time
{
  const odd = /-/, put = (by) => 'a-b'.replace(by, () => '+');
  run(() => put(odd));
  let asked = 0;
  odd.lastIndex = { valueOf() { asked++; return 0; } };
  assert.strictEqual(run(() => put(odd), 30), 'a+b');
  assert.strictEqual(asked, 30);
  odd.lastIndex = 7;
  assert.strictEqual(run(() => put(odd), 30), 'a+b');
  assert.strictEqual(odd.lastIndex, 7);
}
// much of it, with collections in between
{
  const long = 'The <b>quick</b> & "brown" fox jumps, and '.repeat(300);
  assert.strictEqual(run(() => esc(long), 20), slow(long, /[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]));
  assert.strictEqual(run((i) => long.replace(/\w+/g, (m) => { if (i % 5 === 0 && m === 'fox') globalThis.gc?.(); return m.toUpperCase(); }), 20), long.toUpperCase());
}
console.log('ok');
