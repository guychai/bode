// Texts of strangers that are long and odd: URLs with many dots, queries with many parameters, files with variables and much space. The time grows with the text and no faster.
process.noDeprecation = true;
const { parseEnv } = require('util'), url = require('url');
const n = 200000;
const show = (name, f) => { const t = performance.now(); let r; try { r = f(); } catch (e) { r = `${e.name}: ${e.message}`; } r = String(r); console.log(name, r.length, r.slice(0, 60)); if (performance.now() - t > 20000) console.log('too slow'); };
for (const base of ['http://a/b/c?q', 'file:///C:/a/b', 'x:/a/b', 'x:opaque']) {
  for (const p of ['../', './', '%2e%2E/', 'a/../', '..\\', '//', '/C|/../', 'a/%2e/', '.%2e/', 'é/']) show(`${base} ${p}`, () => new URL(p.repeat(n / 10), base).href);
}
show('up', () => new URL('a/'.repeat(n) + '../'.repeat(n - 1), 'http://h/').href);
show('down', () => new URL('../'.repeat(n) + 'a/'.repeat(9), 'file:///D:/x/').href);
for (const t of ['file:///C:/..', 'file:///C|/../..', 'file://h/C|/..', 'file:C|/x/../..', 'file:/a/../C|/', 'http://h/C|/..', 'x:/..//p', 'x:/.//p', 'x:/a/..//p', 'x:/%2e%2e//p', 'x://h/..//p', 'http:\\\\h\\a\\..\\b', 'x:/a\\..\\b', 'http://h/.%2E?/../#/../', 'http://h/ %zz%/"<>`{}^|\u{1F600}\ud800'])
  show(t, () => new URL(t).href);
const q = new URLSearchParams('a=1&b=2&'.repeat(n));
show('delete', () => { q.delete('a'); return q.size; });
show('set', () => { q.set('b', 3); return q; });
const s = new URLSearchParams(); for (let i = 0; i < n; i++) s.append('k' + (i * 7919) % 1000, i);
show('sort', () => { s.sort(); return s; });
show('legacy', () => url.resolve('http://a/b/', '../'.repeat(n / 10)));
for (const [k, t] of Object.entries({ spaces: ' '.repeat(n) + 'A=1', lines: ' \n'.repeat(n) + 'A=1', value: 'A=' + ' '.repeat(n) + 'x', after: 'A=x' + ' '.repeat(n) + 'y', quotes: 'A="\n'.repeat(n / 4), keys: 'A\n'.repeat(n), equals: '='.repeat(n), hashes: 'A=' + '#'.repeat(n) }))
  show(`env ${k}`, () => { const e = parseEnv(t); return JSON.stringify(Object.entries(e).slice(0, 3)).slice(0, 80); });
