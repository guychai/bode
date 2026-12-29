'use strict';
// replace, split, search, match of all, trim and flags from machine code, and what must send them back: the results must not depend on how hot the code is.
const out = [];
const put = (s, by, to) => s.replace(by, to);
const cut = (s, by) => s.split(by);
const find = (s, re) => s.search(re);
const all = (s, re) => s.match(re);
const flags = (re) => re.flags + '/' + re.source;
const trims = (s) => [s.trim(), s.trimStart(), s.trimEnd()];
const shown = () => [RegExp.$1, RegExp.$2, RegExp.lastMatch, RegExp.leftContext.length, RegExp.rightContext.length, RegExp.lastParen].join('|');
const texts = ['', 'a', 'aa', 'some-dashed-name', 'one, two,three ,four', 'x'.repeat(300) + '-y', 'a,b,c'.repeat(150), 'q'.repeat(1100), 'ab'.repeat(500), '\u{1F600}a\u{1F601}', '𐐨-x-𐐨', ' x-y\t', 'part of-' + 'z'.repeat(600)];
const make = () => [/-(\w)/g, /-(\w)/, /-/g, /a/g, /a/, /\s*,\s*/, /(,)|(-)/g, /(?:)/g, /(?:)/gu, /(?:)/, /./gu, /b?/g, /$/g, /$/, /^/, /-y$/, /nothing/g, /nothing/, /a/y, /a/gy, /(?<n>-)(x)?/g, /(q)+/g, /-/d, /(((((((((((((((((-)))))))))))))))))/g];
const putting = ['', '_', 'long replacement', '$', '$1', '[$&]', 'ü', 'w'.repeat(1000)];
function round(times) {
  let seen;
  for (let i = 0; i < times; i++) {
    seen = [];
    for (const s of texts) {
      for (const re of make()) {
        re.lastIndex = 1;
        /(z)/.exec('z');
        for (const p of putting) seen.push(put(s, re, p), re.lastIndex, shown());
        re.lastIndex = 1;
        seen.push(put(s, re, (...m) => `<${m.length}${m[0]}>`), re.lastIndex, shown());
        /(z)/.exec('z');
        re.lastIndex = 1;
        seen.push(cut(s, re).join('\n'), cut(s, re).length, re.lastIndex, shown());
        /(z)/.exec('z');
        seen.push(find(s, re), re.lastIndex, shown());
        re.lastIndex = 1;
        const m = all(s, re);
        seen.push(m === null ? 'null' : m.join('\n') + Object.keys(m).join(), re.lastIndex, shown());
      }
      for (const by of ['', '-', 'a', 'ab', ',', 'q', 'nothing', '-y', '-x-']) {
        for (const p of putting) seen.push(put(s, by, p));
        seen.push(put(s, by, (...m) => `<${m.length}${m[1]}>`), cut(s, by).join('\n'), cut(s, by).length);
      }
      seen.push(...trims(s));
    }
  }
  return seen.join('\n');
}
const cold = round(1);
for (const n of [4, 12]) if (round(n) !== cold) { out.push('differs when hot ' + n); break; }
out.push(cold);

// white space of every kind, at each end
for (let k = 0; k < 40; k++) { let l = ''; for (let c = 0; c < 0x3100; c += c < 256 ? 1 : 7) { const x = String.fromCharCode(c); l += trims(x + 'a' + x).map((t) => t.length).join('') + trims(x).map((t) => t.length).join(''); } if (k === 0 || k === 39) out.push(l); }
for (const x of ['\u1680', '\u2000', '\u200a', '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff', '\u200b', '\u180e']) out.push(trims(` ${x} a b ${x} `).map((t) => t.length).join());
for (let i = 0; i < 200; i++) if (i % 199 === 0) out.push(flags(/a\/b/gimsuy), flags(new RegExp('/\n', 'yg')), flags(/x/), flags(new RegExp('', 'v')));

// assertions hold between the halves of a pair, where no character begins
const between = [/\B/u, /\B/gu, /\B/yu, /(?!a|b|c|^)/u, /(?<!^)(?!c)(?!b)/u, /(?<=b)(?=.)/u, /(?!\u{10428}|a|b)/u, /(?<=[^b])(?<!a)(?<!^)/u, /\B./u, /(?<![ab]|^)/u, /\B.*/v, /\B[^a]*?(?=b|$)/gu, /(?<!^)\B(.|)/gu, /(?<=(.)|a)\B(?!\1)/giu, /(?<!^)(?:[\ud800-\udfff]|)/gu, /\b|\B(?<!^)/gv];
for (let i = 0; i < 100; i++) for (const re of between) for (const s of ['ab\u{10428}c', '\u{10428}\u{10428}', '\udc28\ud801\ud801\udc28a b', '\u{1F600}\udc28']) {
  re.lastIndex = 0;
  const m = re.exec(s), v = [m && m.index, m && m[0], re.lastIndex, find(s, re), put(s, re, '-'), cut(s, re), all(s, re)];
  if (i % 99 === 0) out.push(JSON.stringify(v));
}
// as many pieces as machine code makes an array of, and a few more
for (const n of [1, 2, 126, 127, 128, 129, 130, 180, 255, 256, 257, 600]) for (const end of ['', '-', '--b']) {
  const s = Array.from({ length: n }, (_, i) => 'a' + i % 7).join('-') + end;
  for (let i = 0; i < 3; i++) out.push([cut(s, '-'), cut(s, /-/), cut(s, /(-)/), cut(s, /-(a)?/), all(s, /\w+/g), cut(s, '-a')].map((l) => l.length + l.join('|')).join());
}
// from between the halves of a pair
for (const source of ['\\B', '(?!.)', '(?<!b)', '𐐨', '.', '']) for (const f of ['yv', 'yu', 'gu', 'gyu']) for (const s of ['ab𐐨c', '😀😀']) for (let at = 0; at <= 5; at++) {
  const re = new RegExp(source, f), row = [source, f, at];
  for (const go of [() => re.exec(s), () => re.test(s), () => s.match(re), () => put(s, re, '|')]) { re.lastIndex = at; row.push(go(), re.lastIndex); }
  out.push(JSON.stringify(row));
}
// between the halves of a pair: never with u and y, else also there
class Own extends RegExp {}
for (const source of ['\\b', '$', '(?!.)', '\\B', '(?<!a)', '(\\B)|-', '', 'x*']) for (const f of ['u', 'yu', 'gyu', 'v', 'yv', 'gyv']) for (const s of ['ab𐐨c', 'a😀b😀', 'cat𐐀Ā', 'abc', '--']) for (const R of [RegExp, Own]) out.push(JSON.stringify([source, f, cut(s, new R(source, f))]));
for (const n of [32767, 32768]) { try { new RegExp('()'.repeat(n)); out.push('fine'); } catch (e) { out.push(e.message.slice(-20)); } }

// arrays that are made have what arrays have, and strings are what others are
for (let i = 0; i < 300; i++) {
  const a = cut('a-b-c', '-'), b = cut('a-b-c', /-/), c = all('a-b', /\w/g);
  a.push('d'); b.length = 1; c[5] = 1;
  if (i % 299 === 0) out.push(JSON.stringify([a, b, c]), Array.isArray(a), Object.getPrototypeOf(b) === Array.prototype, { ['ab']: 1 }[put('a-', '-', 'b')], put('xy', 'x', '') === 'y', put('xy', /xy/, '') === '');
}
// what cannot be made into text, and what makes itself
const tries = [() => put('a', 'a', Symbol()), () => put('a', /a/, { toString() { return 'made'; } }), () => put('a', /a/, undefined), () => put('a', 'a', null), () => put('a', { [Symbol.replace]: () => 'own' }, 'x'), () => put('a', { toString: () => 'a' }, 'x'),
  () => cut('a', { [Symbol.split]: () => 'own' }), () => cut('a1b', 1), () => cut('undefined'), () => cut('a', null), () => put.call(null, 5, 1, 2), () => put('a', /a/, class { }), () => put('abc', 'b', (m, at, s) => m + at + s), () => find('abc', 'c'), () => find('abc', { [Symbol.search]: () => 'own' }),
  () => put('abc', /b/g, function() { return `${this === undefined}${arguments.length}`; }), () => put('aaa', /a/g, () => { throw new RangeError('x'); }), () => put('a', /a/, Math.max)];
for (let i = 0; i < 3; i++) for (const f of tries) { try { const v = f(); out.push(typeof v === 'object' ? JSON.stringify(v) : String(v)); } catch (e) { out.push(e.name); } }

// changed on the way
const state = () => out.push(put('a-b', /-/g, '+'), cut('a-b', /-/).join(), find('a-b', /-/), String(all('a-b', /-/g)), flags(/a/gi));
state();
const keep = Object.getOwnPropertyDescriptor(RegExp, Symbol.species);
Object.defineProperty(RegExp, Symbol.species, { configurable: true, get() { return function(re, f) { return new RegExp('b', f); }; } });
state();
Object.defineProperty(RegExp, Symbol.species, keep);
state();
const { exec } = RegExp.prototype;
RegExp.prototype.exec = function(s) { const m = exec.call(this, s); if (m) m[0] = 'mine'; return m; };
state();
RegExp.prototype.exec = exec;
state();
const flag = Object.getOwnPropertyDescriptor(RegExp.prototype, 'global');
Object.defineProperty(RegExp.prototype, 'global', { configurable: true, get() { return false; } });
state();
Object.defineProperty(RegExp.prototype, 'global', flag);
RegExp.prototype[Symbol.replace] = () => 'replaced';
RegExp.prototype[Symbol.split] = () => ['split'];
state();
const there = require('vm').runInNewContext('({ cut: (s, by) => s.split(by), all: (s, re) => s.match(re), re: /-/g, A: Array })');
for (let i = 0; i < 300; i++) {
  const a = there.cut('a-b', '-'), b = cut('a-b', '-'), c = there.all('a-b', there.re), d = all('a-b', there.re);
  if (i % 299 === 0) out.push([a, b, c, d].map((x) => x instanceof Array ? 'here' : x instanceof there.A ? 'there' : 'none').join());
}
const { createHash } = require('crypto');
// (made with Node: with an argument it prints them)
const got = createHash('md5').update(out.join('\n')).digest('hex');
if (process.argv[2]) console.log(out.join('\n'));
else if (got !== '71531cbc1c2c0467274c16b46e3b2d70') throw new Error(`other results: ${got}`);
else console.log('ok');
