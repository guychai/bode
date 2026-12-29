'use strict';
// test, exec and match from machine code, and all that must send them back to the interpreter: the results must not depend on how hot the code is.
const out = [];
const show = (m) => m === null ? 'null' : JSON.stringify([...m]) + '@' + m.index + ':' + m.input + ':' + (m.groups ? JSON.stringify(m.groups) : m.groups) + (m.indices ? JSON.stringify(m.indices) : '');
const test = (re, s) => re.test(s);
const exec = (re, s) => re.exec(s);
const match = (s, re) => s.match(re);
const texts = ['', 'a', 'ab 12', 'key=value', 'x'.repeat(40) + 'key = 7' + 'y'.repeat(40), '\u{1F600}a\u{1F601}', 'äöü ÄÖÜ', 'aaa', 'a\nb'];
const make = () => [/\d+/, /(\w+)\s*=\s*(\w+)/, /a/g, /a/y, /(b)?(a)/g, /(?<k>\w+)=(?<v>\w+)/, /(?:)/g, /(?:)/gu, /./gu, /(.)(?:)/dy, /^$/m, /((((((((((((((((a))))))))))))))))/, /(x+)(y+)?$/, /\u{1F601}/gu, /[^a]/gy];

function round(times) {
  const res = make();
  const seen = [];
  for (let i = 0; i < times; i++) {
    /z/.exec('z');
    for (const s of texts) for (const re of res) {
      const a = test(re, s) + '/' + re.lastIndex;
      const b = show(exec(re, s)) + '/' + re.lastIndex + '/' + RegExp.$1 + '|' + RegExp.lastMatch + '|' + RegExp.lastParen + '|' + RegExp.rightContext;
      const c = show(match(s, re)) + '/' + re.lastIndex;
      if (i === times - 1) seen.push(a + ' ' + b + ' ' + c);
    }
    // each round starts from the same state
    for (const re of res) re.lastIndex = 0;
  }
  return seen.join('\n');
}
const cold = round(1);
for (let i = 0; i < 6; i++) if (round(i * 60 + 1) !== cold) { out.push('differs when hot ' + i); break; }
out.push(cold);

// lastIndex of every kind
const odd = [0, -0, 1, 2, 3, 100, -1, 1.5, NaN, Infinity, '1', null, undefined, true, 2 ** 40, { valueOf: () => 1 }];
for (let i = 0; i < 100; i++) {
  const line = [];
  for (const re of [/a/g, /a/y, /a/]) for (const at of odd) {
    re.lastIndex = at;
    line.push(test(re, 'aaa'), String(re.lastIndex));
    re.lastIndex = at;
    line.push(show(exec(re, 'aaa')), String(re.lastIndex));
  }
  if (i === 0) out.push(line.join());
  if (i === 99) out.push(line.join());
}
// what was read before the call stays what it was
function held(re) { const was = re.lastIndex; re.test('aaa'); return was * 10 + re.lastIndex; }
{ const re = /a/g; let sum = 0; for (let i = 0; i < 400; i++) sum += held(re); out.push(sum); }
// numbers in registers over a search
function floats(re, n) { let [a, b, c, d, e, f] = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5]; for (let i = 0; i < n; i++) { if (re.test('zzzzzzzzzzzzzzzzzzzzzzzq')) a += b; b += c; c += d * 0.5; d += e * 0.25; e += f; f += 0.125; } return [a, b, c, d, e, f].join(); }
out.push(floats(/[qk]/, 300));

// frozen, with more properties, of a class, from another prototype
const hot = (re) => { const l = []; for (let i = 0; i < 3; i++) { try { l.push(test(re, 'aXa'), show(exec(re, 'aXa')), show(match('aXa', re)), String(re.lastIndex)); } catch (e) { l.push(e.name); } } return l.join(); };
class Mine extends RegExp { exec(s) { const m = super.exec(s); if (m) m[0] = 'mine'; return m; } }
class Plain extends RegExp {}
const own = /a/g; own.exec = () => null;
const extra = /X/g; extra.more = 1;
const bare = /a/g; Object.setPrototypeOf(bare, null);
const fixed = /X/g; Object.defineProperty(fixed, 'lastIndex', { writable: false });
for (const re of [Object.freeze(/a/g), Object.freeze(/a/), Object.seal(/X/g), new Mine('a', 'g'), new Plain('X', 'y'), own, extra, bare, fixed, Object.create(/a/), Object.create(RegExp.prototype, { lastIndex: { writable: true, value: 0 } })]) out.push(hot(re));

// much to try, and a deep stack
out.push(test(/^(a+)+$/, 'a'.repeat(18) + 'b'), test(/^(?:a|b)*c/, 'ab'.repeat(3000)), test(/^(?:a|b)*c/, 'ab'.repeat(3000) + 'c'));
for (let i = 0; i < 100; i++) if (test(/^(a+)+$/, 'aaaaaaaaaaaab') || !test(/(a|b)\1c/, 'abbc') || !test(/(\w)\1/i, 'xaA')) out.push('wrong');

// RegExp.prototype changes, and changes back
const was = Object.getOwnPropertyDescriptors(RegExp.prototype);
const some = () => { const l = []; for (let i = 0; i < 80; i++) { const re = /(b)/g; const x = [test(re, 'abc'), show(exec(/(b)/, 'abc')), show(match('abc', /(b)/)), re.lastIndex, 'a-b'.split(/-/).length, 'abc'.replace(/b/g, 'x')].join(); if (i === 0 || i === 79) l.push(x); } return l.join(' '); };
out.push(some());
RegExp.prototype.exec = function (s) { const m = was.exec.value.call(this, s); if (m) m.index = 77; return m; };
out.push(some());
Object.defineProperty(RegExp.prototype, 'exec', was.exec);
out.push(some());
Object.defineProperty(RegExp.prototype, 'flags', { configurable: true, get() { return ''; } });
out.push(some());
Object.defineProperty(RegExp.prototype, 'flags', was.flags);
RegExp.prototype[Symbol.match] = () => null;
out.push(some());
Object.defineProperty(RegExp.prototype, Symbol.match, was[Symbol.match]);
RegExp.prototype.later = 1;
out.push(some());
delete RegExp.prototype.later;
out.push(some());
// results are ordinary arrays
{ const m = exec(/(a)(b)?/, 'xab'); m.push('more'); m.index++; m.other = 1; out.push(Object.keys(m).join(), m.length, m.index, Array.isArray(m), Object.getPrototypeOf(m) === Array.prototype, JSON.stringify(Object.getOwnPropertyDescriptor(m, 'groups'))); }
// what is found stays when the memory of others goes
{ const kept = []; for (let i = 0; i < 20000; i++) { const m = /(\w+)-(\w+)/.exec('left' + i + '-right' + i); if (i % 1000 === 0) kept.push(m[1] + m[2] + m.input + m.index); } out.push(kept.join()); }
RegExp.input = 'set'; out.push(RegExp.input, RegExp.$_, RegExp.lastMatch);
// (made with Node: it prints the same)
const hash = require('node:crypto').createHash('sha256').update(out.join('\n')).digest('hex').slice(0, 16);
if (hash !== '52b172487e7bb0fa') { console.log(out.join('\n')); throw new Error(`other results: ${hash}`); }
console.log('ok');
