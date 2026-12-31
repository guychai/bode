// The order of texts by the rules of a language, in hot code: machine code compares ASCII itself and leaves all else to the engine
const all = []; for (let i = 0; i < 128; i++) all.push(String.fromCharCode(i));
const words = ['', 'a', 'A', 'ab', 'aB', 'Ab', 'AB', 'abc', 'a b', 'a-b', 'a_b', 'a1', 'a10', 'a2', 'a\u0301', 'á', 'A\u0301', 'ä', 'z', 'Z', 'ø', 'æ', 'ae', 'ß', 'ss', '\t', '\0', 'a\0', '\0a', 'src/internal/one', 'src/internal/One', 'src/internal/one\u0301', 'src/internal/two', 'src/internal/',
  'co-op', 'coop', 'CO-OP', '日本', 'длина', '\ud83d\ude00', '\ud83d', 'e\u0327', 'resume', 'résumé', 'Resume', '10', '9', '1.5', '$5', 'x'.repeat(3000), 'x'.repeat(2999) + 'X', 'x'.repeat(2999) + 'y'];
const hash = (list) => { let h = 7, i = 0; for (const v of list) h = (Math.imul(h, 31) + v * 3 + (i++ & 7)) | 0; return h >>> 0; };
const kinds = {
  usual: (a, b) => a.localeCompare(b), undefined: (a, b) => a.localeCompare(b, undefined), en: (a, b) => a.localeCompare(b, 'en'), sv: (a, b) => a.localeCompare(b, 'sv'), da: (a, b) => a.localeCompare(b, 'da'), options: (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }),
  numeric: (a, b) => a.localeCompare(b, 'en', { numeric: true }), accent: (a, b) => a.localeCompare(b, 'de', { sensitivity: 'accent' }), case: (a, b) => a.localeCompare(b, 'de', { sensitivity: 'case' }), upper: (a, b) => a.localeCompare(b, 'de', { caseFirst: 'upper' }),
};
for (const [n, l, o] of [['C', undefined, undefined], ['Cbase', 'en', { sensitivity: 'base' }], ['Caccent', 'en', { sensitivity: 'accent' }], ['Ccase', 'en', { sensitivity: 'case' }], ['Cnumeric', 'en', { numeric: true }], ['Clower', 'en', { caseFirst: 'lower' }], ['Cpunctuation', 'en', { ignorePunctuation: true }], ['Cda', 'da', undefined], ['Cth', 'th', undefined]]) {
  const c = new Intl.Collator(l, o); kinds[n] = (a, b) => c.compare(a, b); const f = c.compare; kinds[n + ' alone'] = (a, b) => f(a, b);
}
for (const name in kinds) {
  const f = kinds[name], round = () => { const r = []; for (const l of [all, words]) for (const a of l) for (const b of l) r.push(f(a, b)); return r; };
  for (let i = 0; i < 3000; i++) f('abc', 'abd'); // (hot with ASCII first)
  const first = round(), second = round();
  console.log(name, first.length, hash(first), hash(second), first.every((v) => v === 1 || v === -1 || v === 0));
}
// one function for all keys, so that the key itself changes
{
  const cs = [new Intl.Collator('en'), new Intl.Collator('en', { sensitivity: 'base' }), new Intl.Collator('en', { numeric: true }), new Intl.Collator('da')], f = (c, a, b) => c.compare(a, b), r = [];
  for (let i = 0; i < 8000; i++) r.push(f(cs[i & 3], words[i % words.length], words[(i * 7 + 3) % words.length]));
  console.log('changing', hash(r));
}
// texts that are parts and joins of others, and the same text
{
  const f = (a, b) => a.localeCompare(b), long = 'the quick brown fox jumps over the lazy dog '.repeat(20), r = [];
  for (let i = 0; i < 4000; i++) { const a = long.slice(i % 40, 300 + i % 50), b = 'the quick brown ' + long.slice(16 + i % 3, 200 + i % 9) + (i & 1 ? 'A' : 'a'); r.push(f(a, b), f(b, a), f(a, a), f(b, 'the quick brown ' + long.slice(16 + i % 3, 200 + i % 9) + 'a')); }
  console.log('parts', hash(r));
}
// sorting, and what is no text
{
  const l = []; let x = 1; for (let i = 0; i < 500; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; l.push(x.toString(36).slice(0, 2 + x % 5) + (i % 9 ? '' : 'É')); }
  const same = (a, b) => a.join() === b.join(), one = l.slice().sort((a, b) => a.localeCompare(b));
  for (let i = 0; i < 30; i++) if (!same(one, l.slice().sort((a, b) => a.localeCompare(b, 'en'))) || !same(one, l.slice().sort(new Intl.Collator('en').compare)) || !same(one, l.slice().sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'variant' })))) throw new Error('sorted in other ways');
  console.log(one.slice(0, 12).join(), one.slice(-5).join());
}
const f = (a, b, l) => String.prototype.localeCompare.call(a, b, l), c = new Intl.Collator().compare;
for (let i = 0; i < 3000; i++) { f('a', 'b'); c('a', 'b'); }
for (const [a, b] of [[1, 2], ['undefined', undefined], ['null', null], [{ toString: () => 'b' }, 'a'], [undefined, 'a'], [Symbol('s'), 'a'], ['a', Symbol('s')], ['a', { toString() { throw new Error('mine'); } }]])
  for (const g of [f, c]) try { console.log(g(a, b)); } catch (e) { console.log(e.name, e.message); }
for (const l of ['xx-invalid-locale-name', 'e', ['de', 'en'], [], null, 5]) try { console.log(JSON.stringify(l), f('a', 'b', l), f('b', 'a', l)); } catch (e) { console.log(JSON.stringify(l), e.name, e.message); }
// the options are asked in order, each time
{ const seen = []; const o = new Proxy({}, { get(t, k) { seen.push(k); return k === 'numeric' ? 'yes' : undefined; } }); for (let i = 0; i < 3; i++) console.log('a10'.localeCompare('a9', 'en', o)); console.log(seen.length, seen.slice(0, 7).join()); }

// numbers: zeros in front, one inside of what both begin with, more digits than are compared at once
{
  const C = new Intl.Collator('en', { numeric: true }), B = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  const L = [['1', '01'], ['a1', 'a01'], ['a01b', 'a1a'], ['a01b', 'a1B'], ['a1B', 'a01b'], ['0', '00'], ['0', ''], ['a0', 'a'], ['a00', 'a0'], ['0a', '00b'], ['12', '1a'], ['12', '1-'], ['1.5', '1.50'], ['1.05', '1.5'], ['1 2', '12'], ['9'.repeat(300), '1' + '0'.repeat(300)], ['0'.repeat(300) + '1', '1'], ['A1', 'a01'], ['a01', 'A1'], ['a01', 'A1b'], ['1' + '2'.repeat(254) + '3', '1' + '2'.repeat(254) + '4'], ['1' + '2'.repeat(254) + '34', '1' + '2'.repeat(254) + '35'], ['1' + '2'.repeat(255), '1' + '2'.repeat(254)], ['x'+'12345678'.repeat(40), 'x0'+'12345678'.repeat(40)], ['1' + '0'.repeat(254) + '2', '1' + '0'.repeat(254)], ['2'+'0'.repeat(253)+'1a5', '2'+'0'.repeat(253)+'1a4']];
  console.log(L.map(([a, b]) => [C.compare(a, b), C.compare(b, a), B.compare(a, b)].join()).join(' | '));
  const files = Array.from({ length: 300 }, (_, i) => `${'fF'[i % 7 & 1]}ile${'0'.repeat(i % 3)}${i * 37 % 100}${['', '.b', '-2', '-10', ' é'][i % 5]}`);
  console.log(files.toSorted(C.compare).join(), files.toSorted((a, b) => a.localeCompare(b, 'en', { numeric: true })).join() === files.toSorted(C.compare).join());
}
