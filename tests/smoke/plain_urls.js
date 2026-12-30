// Most URLs are taken apart without the parser. Here each also goes through the parser, which a space at the start makes it do, and both must agree.
'use strict';
const assert = require('assert');
let seed = 7;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
const pick = (l) => l[rnd(l.length)];
const schemes = ['http:', 'https:', 'ws:', 'wss:', 'ftp:', 'file:', 'foo:'];
const hosts = ['a', 'example.com', 'localhost', 'a.b-c.d_e', 'xn--4ca.com', '1.2.3.4', 'a..b', 'A.com', ''];
const ports = ['', '', ':80', ':443', ':8080', ':3000', ':70000', ':'];
const segments = ['', 'a', 'b.js', '.', '..', '.x', '%2e', 'a%20b', '@x', "'", '~', 'c|', '\\', ':'];
const queries = ['', '', '?', '?a=b', '?a=b&c=d+e', '?/x/y', '?a?b', "?'", '?:1'];
const hashes = ['', '', '#', '#x', '#/x?y', '#:80'];
const parts = ['href', 'origin', 'protocol', 'username', 'password', 'host', 'hostname', 'port', 'pathname', 'search', 'hash'];
const show = (u) => JSON.stringify([parts.map((k) => u[k]), [...u.searchParams]]);
const attempt = (f) => { try { return f(); } catch (e) { return e.code; } };
let good = 0;
for (let i = 0; i < 4000; i++) {
  let path = '';
  for (let j = rnd(4); j > 0; j--) path += '/' + pick(segments);
  const text = pick(schemes) + '//' + pick(hosts) + pick(ports) + path + pick(queries) + pick(hashes);
  const plain = attempt(() => show(new URL(text))), parsed = attempt(() => show(new URL(' ' + text)));
  assert.strictEqual(plain, parsed, text);
  assert.strictEqual(URL.canParse(text), plain !== 'ERR_INVALID_URL', text);
  if (plain === 'ERR_INVALID_URL') continue;
  good++;
  for (const other of ['x/../y', '/x/./y?z', '?q', '#h', '..', '//c/d', '']) {
    const known = attempt(() => new URL(other, text).href);
    assert.strictEqual(known, attempt(() => new URL(' ' + other, ' ' + text).href), `${other} of ${text}`);
    assert.strictEqual(known, attempt(() => new URL(other, new URL(text)).href), `${other} of ${text}`);
  }
  const a = new URL(text), b = new URL(' ' + text), name = pick(['pathname', 'host', 'port', 'search', 'hash', 'protocol', 'username']), value = pick(['x', '/y/../z', '8080', '', '..', 'ws:']);
  if (rnd(2)) void a.pathname;
  a[name] = value; b[name] = value;
  assert.strictEqual(show(a), show(b), `${name} = ${value} of ${text}`);
}
assert.ok(good > 1500);
// neither they nor their parameters can be sent, also as part of something
for (const x of [new URL('http://a/b'), new URLSearchParams('a=1')]) for (const sent of [x, { x }, [x]]) assert.throws(() => structuredClone(sent), { name: 'DataCloneError' });
assert.deepStrictEqual([...new URLSearchParams('&a=1&&b&=c&d=e=f&')], [['a', '1'], ['b', ''], ['', 'c'], ['d', 'e=f']]);
assert.deepStrictEqual([...new URLSearchParams('x&y&z')].join(), 'x,,y,,z,');
// patterns with numbers for names
const last = ({ 0: a, 2: c, 5: none = 'missing', 1.5: half, ...rest }) => [a, c, none, half, Object.keys(rest).join()];
const first = ({ 0: a, 2: c, 5: none = 'missing', 1.5: half }) => [a, c, none, half];
for (let i = 0; i < 500; i++) {
  assert.deepStrictEqual(first(['p', 'q', 'r']), ['p', 'r', 'missing', undefined]);
  assert.deepStrictEqual(first('pqr'), ['p', 'r', 'missing', undefined]);
  assert.deepStrictEqual(first({ 0: 1, 1.5: 2 }), [1, undefined, 'missing', 2]);
  assert.deepStrictEqual(last(['p', 'q', 'r']), ['p', 'r', 'missing', undefined, '1']);
}
const asked = [];
const { 1: one, 4294967295: big } = new Proxy([1, 2], { get(t, k) { asked.push(k); return t[k]; } });
assert.deepStrictEqual([one, big, asked], [2, undefined, ['1', '4294967295']]);
assert.throws(() => { const { 1: x } = null; return x; }, TypeError);
console.log('ok');
