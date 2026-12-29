'use strict';
// Named groups and matchAll from machine code: the same as from the interpreter, however hot the code is.
const { createHash } = require('node:crypto');
const out = [];
const show = (m) => m === null ? 'null' : JSON.stringify([...m]) + '@' + m.index + ':' + (m.groups ? Object.keys(m.groups).map((k) => k + '=' + m.groups[k]).join('&') + (Object.getPrototypeOf(m.groups) === null) : m.groups) + (m.indices ? JSON.stringify([m.indices, m.indices.groups]) : '');
const names = (n) => Array.from({ length: n }, (_, i) => `(?<g${i}>.)`).join('');
const text = 'on 2024-05-17 and 1999-12-31, key=value; 😀a😀 aaa';
const makers = [() => /(?<year>\d{4})-(?<month>\d\d)/, () => /(?<year>\d{4})-(?<month>\d\d)-(?<day>\d\d)/g, () => /(?<a>x)?(?<b>\d)(z)?(?<c>\d)(?<d>q)?/, () => /(?<k>\w+)=(?<v>\w+)/d, () => /(?<k>\w+)=(?<v>\w+)/y,
  () => /(?:(?<n>2)|(?<n>9))(?<m>\d)/g, () => /(?<__proto__>a)(?<constructor>a)/, () => /(?<toString>\d)/g, () => /(?<é>a)/u, () => /(?<whole>.*)/s, () => /(?<none>)/g, () => /(a)(?<b>a)(a)/g,
  ...[1, 2, 3, 4, 5, 10, 11, 12, 13, 15, 16, 20].map((n) => () => new RegExp(names(n), n % 2 ? 'g' : ''))];
const exec = (re, s) => re.exec(s), match = (s, re) => s.match(re);
/** All that `for`-`of` gives, and what is left behind. */
function each(s, re) { const l = []; for (const m of s.matchAll(re)) l.push(show(m)); return l.join(' ') + '/' + re.lastIndex + '/' + RegExp.$1 + '|' + RegExp.lastMatch; }
function some(s, re, n) { const it = s.matchAll(re), l = []; for (const m of it) { l.push(m[0]); if (l.length === n) break; } for (const m of it) l.push('more', m.index); l.push(JSON.stringify(it.next())); return l.join(); }

function round(times, more) {
  let line;
  for (let i = 0; i < times; i++) {
    line = [];
    for (const f of more) for (const make of makers) {
      const re = make();
      /z/.exec('z');
      try { line.push(f(re)); } catch (e) { line.push(e.name + e.message); }
    }
  }
  return line.join('\n');
}
const ways = [(re) => show(exec(re, text)) + re.lastIndex + show(exec(re, text)) + show(exec(re, 'nothing')) + re.lastIndex, (re) => String(match(text, re)?.groups?.k), (re) => each(text, re), (re) => some(text, re, 2)];
for (const f of ways) { const cold = round(1, [f]); if (round(150, [f]) !== cold) out.push('differs when hot'); out.push(cold); }

// matchAll with flags, empty matches, and places to begin
const texts = ['', 'a', 'abc', '😀', 'x😀y😀', '\ud83d\ud83d\ude00', 'a\nb\n', 'aXbXXc', 'x'.repeat(50)];
const all = [/a/g, /(?:)/g, /(?:)/gu, /(?:)/gv, /x*/g, /x*/gu, /X?/gi, /^/gm, /$/gm, /(?=.)/gu, /./gy, /(?:)/gy, /b|$/g, /(?<n>x)*/g, /[^]/gu, /\b/g];
for (let i = 0; i < 60; i++) {
  const line = [];
  for (const re of all) for (const s of texts) for (const at of [0, 1, 3]) { re.lastIndex = at; line.push(each(s, re)); }
  if (i === 0 || i === 59) out.push(line.join('\n'));
}

// what the program does meanwhile
function meddle(what) {
  const l = [], it = 'a1b2c3d4e5f6'.matchAll(/(?<c>[a-z])(\d)/g);
  let n = 0;
  for (const m of it) { l.push(m.groups.c + m[2]); if (++n === 3) what(it); }
  return l.join();
}
for (let i = 0; i < 200; i++) meddle(() => {});
const exec0 = RegExp.prototype.exec, proto = Object.getPrototypeOf(''.matchAll(/a/g)), next0 = proto.next;
out.push(meddle((it) => it.next()));
out.push(meddle(() => { RegExp.prototype.exec = function (s) { const m = exec0.call(this, s); if (m) m[2] = '!'; return m; }; }));
RegExp.prototype.exec = exec0;
out.push(meddle(() => { proto.next = () => ({ done: true }); }), meddle(() => {}));
proto.next = next0;
out.push(meddle(() => { Object.prototype.c = 7; }));
delete Object.prototype.c;
// a species of one's own gets the calls
class Mine extends RegExp { exec(s) { const m = super.exec(s); if (m) m[0] = m[0].toUpperCase(); return m; } }
for (let i = 0; i < 100; i++) { const l = some('abab', new Mine('(?<x>a)|b', 'g'), 9); if (i === 99) out.push(l); }
try { for (const m of 'a'.matchAll(/a/)); } catch (e) { out.push(e.message); }
for (let i = 0; i < 100; i++) { const [a, , b] = 'a b c'.matchAll(/\w/g), l = [...'a b c'.matchAll(/(?<w>\w)/g)].map((m) => m.groups.w), f = Array.from('a b'.matchAll(/\w/g), (m) => m.index); if (i === 99) out.push(a.index + b[0] + l + f); }

// each has groups of its own, which live on
const kept = [];
for (let i = 0; i < 20000; i++) { const m = /(?<a>\d+)-(?<b>\d+)-(?<c>x)?(?<d>\d)(?<e>\w+)/.exec(`${i}-${i + 1}-7end${i}`); if (i % 500 === 0) kept.push([i, m.groups]); m.groups.a = 'changed'; m.groups.more = i; }
for (const [i, g] of kept) if (JSON.stringify(g) !== JSON.stringify({ a: 'changed', b: String(i + 1), d: '7', e: 'end' + i, more: i }) || g.c !== undefined || Object.keys(g).length !== 6) throw new Error('groups of ' + i);

const found = out.join('\n');
if (process.argv[2] === 'show') console.log(found);
const hash = createHash('sha256').update(found).digest('hex');
if (hash !== '615ddd4b6033d683d9c520a5392d34adaefaf6fbc525a93873f78d7217824dcc') { console.log(hash); process.exitCode = 1; } // what Node gives
