// Arrays of texts turned into one text: of all kinds of texts, against the same built by hand, and without copies that nobody needs. joined-arrays.txt is what Node prints.
const assert = require('node:assert');
const out = [], log = (...a) => out.push(a.join(' '));
const long = 'abcdefghij'.repeat(100), wide = 'äöü€漢字'.repeat(150);
let grown = '';
for (let i = 0; i < 400; i++) grown += String.fromCharCode(97 + i % 26) + i;
const texts = {
  empty: '', one: 'x', wideOne: '€', short: 'hello', wideShort: 'hé€', long, wide,
  linked: long + wide, linked2: long + long.toUpperCase(), cut: long.slice(3, 903), wideCut: wide.slice(1, 890), cutOfLinked: (long + wide).slice(500, 1500), grown,
};
const hash = s => { let h = 0; for (let i = 0; i < s.length; i++) h = h * 31 + s.charCodeAt(i) | 0; return h; };
const names = Object.keys(texts);
let wrong = 0, all = 0;
for (const a of names) {
  for (const sep of [undefined, '', '-', ', ', '€', long]) {
    const alone = [texts[a]].join(sep);
    if (alone !== texts[a]) { wrong++; log('alone', a, sep); }
    for (const b of names) {
      const by = sep === undefined ? ',' : sep;
      const want = texts[a] + by + texts[b], got = [texts[a], texts[b]].join(sep);
      if (got !== want || got.length !== want.length || hash(got) !== hash(want)) { wrong++; log('wrong', a, b, sep); }
      all = all * 7 + hash(got) | 0;
    }
  }
  if (String([texts[a]]) !== texts[a] || [texts[a]] + '' !== texts[a] || `${[[texts[a]]]}` !== texts[a]) { wrong++; log('text of', a); }
}
log('wrong', wrong, all);
// what is no text, holes, and code that runs meanwhile
const list = ['a', { toString() { list.length = 2; return 'b'; } }, 'c', 'd'];
log(list.join('+'), [, 'a', , null, undefined, 1, 2n, true].join('|'), JSON.stringify([[null] + '', [undefined] + '', [,] + '', [[]] + '', [7] + '']));
const own = ['x']; own.push(own); log(own.join('/'), [own].join());
try { new Array(2 ** 30).join(); } catch (e) { log(e.name, e.message); }
Object.prototype[1] = 'inherited'; log(['a', , 'b'].join()); delete Object.prototype[1];
try { [Symbol('s')].join(); } catch (e) { log(e.message); }
// a text alone is the same text: nothing grows
const most = () => process.resourceUsage().maxRSS / 1024;
const failing = f => { let s = 'abcdefghijk', n = 0; try { for (;;) { s = f(s); n++; } } catch (e) { return [n, s.length, e.name, e.message].join(' '); } };
const before = most();
log(failing(s => s + [s]), failing(s => [s] + [s].join('-')), failing(s => String([s]) + s));
log(most() - before < 100 ? 'small' : `grew by ${most() - before} MB`);
const top = (() => { let s = 'a'; while (s.length < 2 ** 28) s += s; return s; })();
for (const f of [() => [top, top, top].join(), () => [1, long + wide, null, undefined, 2.5, grown].join('€€'), () => new Array(1000).fill('a').join('b'.repeat(2 ** 20))]) {
  try { log(f().length); } catch (e) { log(e.name, e.message); }
}
// and those that are thrown away do not pile up: 1.2 GB in all, and later 2
const half = 'x'.repeat(2 ** 23);
let sum = 0;
for (let i = 0; i < 40; i++) sum += [half, half].join('-').length;
// neither do arrays of large joined texts and other things
let big = 'ab€defgh'; while (big.length < 2 ** 23) big += big;
for (let i = 0; i < 20; i++) sum += [i, big, null, big, { toString() { return big + i; } }].join('-').length + hash([1, big].join().slice(-1000));
// large ones among others are linked, not copied: the same as added by hand, whatever they are made of
const huge = 'abcdefgh'.repeat(2 ** 17), cutHuge = (huge + huge).slice(5, 2 ** 20 + 9), wideHuge = '€' + huge;
const others = [1, null, 'x', undefined, wide, '', long + wide, 2.5];
for (const t of [huge, cutHuge, wideHuge, huge + wideHuge]) {
  for (const list of [[t, 1], [1, t], [t, t], [null, t, undefined], ['', t, ''], [...others, t, ...others, t], [t, [t, [t]]]]) {
    for (const sep of [undefined, '', '--', long]) {
      const by = sep === undefined ? ',' : sep;
      let want = ''; list.forEach((x, i) => { want += (i ? by : '') + (x ?? ''); });
      const got = list.join(sep);
      if (got.length !== want.length || got !== want || got.slice(-3000) !== want.slice(-3000)) log('wrong', list.length, sep, got.length, want.length);
    }
  }
}
log(sum, most() - before < 600 ? 'small' : `grew by ${most() - before} MB`);
// texts that are repeated, short and long, and long ones added to themselves
for (const t of ['x', '€', 'ab', '😀', 'abc', 'x'.repeat(511), wide, long + wide, huge, cutHuge]) {
  for (const n of [0, 1, 2, 3, 7, 100, 1000, 2 ** 20, 2 ** 20 + 1, 2 ** 20 + 77, 3 * 2 ** 20 + 5]) {
    if (t.length * n > 2 ** 24) continue;
    const got = t.repeat(n); let right = got.length === t.length * n;
    for (let i = 0; right && i < got.length; i += 1 + (got.length >> 12)) right = got.charCodeAt(i) === t.charCodeAt(i % t.length);
    if (!right || !got.endsWith(n ? t : '') || got.slice(0, 5000) !== t.repeat(Math.min(n, Math.ceil(5000 / t.length))).slice(0, 5000)) log('repeat', t.length, n, got.length);
  }
}
let twice = 'ab€'.repeat(2 ** 18), hashes = [];
for (let i = 0; i < 5; i++) { twice = twice + twice; hashes.push(hash(twice.slice(-9999)), twice.charCodeAt(twice.length >> 1)); if (i & 1) twice += 'z'; }
log(twice.length, hashes.join(), failing((s) => s + s + s.charAt(s.length >> 1)), failing((s) => s.repeat(3)));
// looks into the middle of a very long text, which is not put together for a few of them: single characters, and pieces across what was joined
{
  const third = 'ab€😀'.repeat(2 ** 17), parts = [third, 'xyz', third.slice(1), '-', third, wide, third];
  let whole = ''; for (const p of parts) whole += p;
  const joined = () => parts.slice(0, 3).join('').concat(parts[3] + parts[4] + (parts[5] + parts[6]));
  const starts = []; let at = 0; for (const p of parts) { starts.push(at); at += p.length; }
  const flat = whole.split('').join('');
  let bad = 0, looks = 0, t = joined();
  const look = (i, n) => {
    looks++;
    const j = Math.min(i + n, at);
    if (t.charCodeAt(i) !== flat.charCodeAt(i) && i < at) bad++;
    if (t[i] !== flat[i] || t.at(i) !== flat.at(i) || t.charAt(i) !== flat.charAt(i) || t.codePointAt(i) !== flat.codePointAt(i)) bad++;
    if (t.slice(i, j) !== flat.slice(i, j) || t.substring(j, i) !== flat.substring(j, i) || !t.startsWith(flat.slice(i, j), i) || !t.endsWith(flat.slice(i, j), j)) bad++;
    if (Object.getOwnPropertyDescriptor(Object(t), i)?.value !== flat[i]) bad++;
  };
  for (const s of starts) for (const d of [-3, -2, -1, 0, 1, 2]) for (const n of [0, 1, 2, 5, 3000]) { t = joined(); if (s + d >= 0) look(s + d, n); }
  for (let i = 0; i < at; i += 9973) look(i, i % 7);
  t = joined(); for (let i = 5; i < at; i += 101) if (t.charCodeAt(i) !== flat.charCodeAt(i)) bad++;
  log('looks', looks, 'bad', bad, at);
}
const file = require('node:path').join(__dirname, 'joined-arrays.txt');
if (process.argv[2] === '--save') require('node:fs').writeFileSync(file, out.join('\n') + '\n');
else assert.strictEqual(out.join('\n') + '\n', require('node:fs').readFileSync(file, 'utf8'));
