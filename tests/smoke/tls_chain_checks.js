// Certificates with extensions of all kinds, as a client and as a server see them.
'use strict';
const c = require('crypto'), tls = require('tls');
const len = (n) => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]));
const tlv = (tag, ...p) => { const b = Buffer.concat(p.map((x) => (typeof x === 'string' ? Buffer.from(x, 'latin1') : x))); return Buffer.concat([Buffer.from([tag]), len(b.length), b]); };
const seq = (...p) => tlv(0x30, ...p), oct = (...p) => tlv(4, ...p), bool = tlv(1, Buffer.from([255])), int = (n) => tlv(2, Buffer.from([n]));
const oid = (text) => { const [a, b, ...rest] = text.split('.').map(Number), out = [a * 40 + b]; for (const n of rest) { const part = [n & 127]; for (let m = n >>> 7; m > 0; m >>>= 7) part.unshift((m & 127) | 128); out.push(...part); } return tlv(6, Buffer.from(out)); };
const bits = (n) => { let unused = 0; while (n && !(n & (1 << unused))) unused++; return tlv(3, Buffer.from([unused, n])); };
const name = (cn) => seq(...(cn === '' ? [] : [tlv(0x31, seq(oid('2.5.4.3'), tlv(12, cn)))]));
const ext = (id, value, critical = false) => seq(oid(id), ...(critical ? [bool] : []), oct(value));
const CA = (path) => ext('2.5.29.19', seq(bool, ...(path === undefined ? [] : [int(path)])), true);
const san = (...list) => ext('2.5.29.17', seq(...list.map((n) => (Array.isArray(n) ? tlv(0x87, Buffer.from(n)) : tlv(0x82, n)))));
const ns = (b, critical) => ext('2.16.840.1.113730.1.1', bits(b), critical);
const constraints = (permitted, excluded) => { const list = (tag, l) => (l ? [tlv(tag, ...l.map((n) => seq(Array.isArray(n) ? tlv(0x87, Buffer.from(n)) : tlv(0x82, n))))] : []); return ext('2.5.29.30', seq(...list(0xa0, permitted), ...list(0xa1, excluded)), true); };
const key = () => c.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const caKey = key(), leafKey = key(), midKey = key();
let serial = 1;
function make(subject, issuer, pub, priv, exts) {
  const alg = seq(oid('1.2.840.10045.4.3.2'));
  const tbs = seq(tlv(0xa0, int(2)), int(++serial), alg, name(issuer), seq(tlv(0x17, '200101000000Z'), tlv(0x17, '490101000000Z')), name(subject), pub.export({ type: 'spki', format: 'der' }), ...(exts.length ? [tlv(0xa3, seq(...exts))] : []));
  return `-----BEGIN CERTIFICATE-----\n${seq(tbs, alg, tlv(3, Buffer.from([0]), c.sign('sha256', tbs, priv))).toString('base64').replace(/.{1,64}/g, '$&\n')}-----END CERTIFICATE-----\n`;
}
/** What a client thinks of the leaf, and a server of the same as a client's. */
const results = [];
async function check(what, { ca = [CA()], leaf = [], cn = 'x', host = 'a.example.com', pub = leafKey.publicKey, mid }) {
  try {
    const root = make('root', 'root', caKey.publicKey, caKey.privateKey, ca);
    const chain = mid ? make(cn, 'mid', pub, midKey.privateKey, leaf) + make('mid', 'root', midKey.publicKey, caKey.privateKey, mid) : make(cn, 'root', pub, caKey.privateKey, leaf);
    const cert = { cert: chain, key: leafKey.privateKey.export({ type: 'pkcs8', format: 'pem' }), ca: root };
    const server = tls.createServer({ ...cert, requestCert: true, rejectUnauthorized: false });
    const seen = new Promise((d) => { server.on('secureConnection', (s) => { d(s.authorizationError ?? 'fine'); s.on('error', () => {}); s.end(); }); server.on('tlsClientError', (e) => d(e.code)); });
    await new Promise((d) => server.listen(0, '127.0.0.1', d));
    const client = await new Promise((d) => { const s = tls.connect({ port: server.address().port, host: '127.0.0.1', servername: host, ...cert, rejectUnauthorized: false }, () => { const e = s.authorizationError; d(e?.code ?? e ?? 'fine'); s.resume(); s.end(); }); s.on('error', (e) => d(e.code)); });
    results.push([what, client, await seen]); server.close();
  } catch (e) { results.push([what, e.code ?? e.message]); }
}
(async () => {
  const s = san('a.example.com');
  await check('plain', { leaf: [s] });
  for (const b of [0x80, 0x40, 0xc0, 0x20, 0x10, 0x08, 0x04, 0x01]) for (const crit of [true, false]) await check(`ns leaf ${b.toString(16)} ${crit}`, { leaf: [s, ns(b, crit)] });
  for (const b of [0x04, 0x02, 0x01, 0x07, 0x40, 0xc0]) await check(`ns ca ${b.toString(16)}`, { ca: [CA(), ns(b, true)], leaf: [s] });
  for (const b of [0x04, 0x02, 0x01, 0x07, 0x40, 0xc0]) await check(`ns only ca ${b.toString(16)}`, { ca: [ns(b, true)], leaf: [s] });
  for (const b of [0x04, 0x02, 0x40]) { await check(`ns mid ${b.toString(16)}`, { mid: [CA(), ns(b, true)], leaf: [s] }); await check(`ns only mid ${b.toString(16)}`, { mid: [ns(b, true)], leaf: [s] }); }
  await check('ns broken', { leaf: [s, ext('2.16.840.1.113730.1.1', int(4))] });
  const N = async (t, p, x, names, cn = 'x', host) => check(`nc ${t}`, { ca: [CA(), constraints(p, x)], leaf: names.length ? [san(...names)] : [], cn, host });
  await N('in', ['example.com'], undefined, ['a.example.com']);
  await N('out', ['example.org'], undefined, ['a.example.com']);
  await N('san dot', ['example.com'], undefined, ['a.example.com.'], 'x', 'a.example.com');
  await N('nc dot', ['example.com.'], undefined, ['a.example.com']);
  await N('nc dot excl', undefined, ['example.com.'], ['a.example.com']);
  await N('wild perm', ['a.example.com'], undefined, ['*.example.com']);
  await N('wild in', ['example.com'], undefined, ['*.example.com']);
  await N('wild excl top', undefined, ['example.com'], ['*.example.com']);
  await N('lead dot', ['.example.com'], undefined, ['a.example.com']);
  await N('lead dot self', ['.example.com'], undefined, ['example.com', 'a.example.com']);
  await N('lead dot excl', undefined, ['.example.com'], ['a.example.com']);
  await N('case', undefined, ['EXAMPLE.com'], ['a.example.COM']);
  await N('empty excl', undefined, [''], ['a.example.com']);
  await N('empty perm', [''], undefined, ['a.example.com']);
  await N('part', undefined, ['ample.com'], ['a.example.com']);
  await N('part perm', ['ample.com'], undefined, ['a.example.com']);
  await N('cn', ['example.org'], undefined, [], 'a.example.com');
  await N('cn excl', undefined, ['example.com'], [], 'a.example.com');
  await N('cn no host', ['example.org'], undefined, [], 'not a host');
  await N('cn with san', undefined, ['example.com'], ['b.org'], 'a.example.com');
  await N('cn with ip san', undefined, ['example.com'], [[1, 2, 3, 4]], 'a.example.com');
  await N('cn _', undefined, ['example.com'], [], 'a_b.example.com', 'a_b.example.com');
  await N('cn nul', undefined, ['example.com'], [], 'a.example.com\0', 'a.example.com');
  await N('cn one', undefined, ['example.com'], [], 'com', 'com');
  await N('wild excl deep', undefined, ['a.b.example.com'], ['*.example.com'], 'x', 'c.example.com');
  await N('wild excl other', undefined, ['a.example.org'], ['*.example.com']);
  await N('wild excl lead', undefined, ['.a.example.com'], ['*.example.com']);
  await N('cn nul mid', undefined, ['example.org'], [], 'a.example.com\0.example.org', 'a.example.com');
  await N('ip', undefined, [[1, 2, 3, 4, 255, 255, 255, 0]], [[1, 2, 3, 9]]);
  await N('ip out', [[1, 2, 3, 4, 255, 255, 255, 0]], undefined, [[1, 2, 4, 9]]);
  await N('ip in', [[1, 2, 3, 0, 255, 255, 255, 0]], undefined, [[1, 2, 3, 9]]);
  await N('ip bad len', undefined, [[1, 2, 3, 4]], [[1, 2, 3, 4]]);
  await check('policies crit', { leaf: [s, ext('2.5.29.32', seq(seq(oid('1.2.3.4'))), true)] });
  await check('policies broken', { leaf: [s, ext('2.5.29.32', int(1), false)] });
  await check('policies twice', { leaf: [s, ext('2.5.29.32', seq(seq(oid('1.2.3.4')), seq(oid('1.2.3.4'))), false)] });
  await check('policy constraints', { ca: [CA(), ext('2.5.29.36', seq(tlv(0x80, Buffer.from([0]))), true)], leaf: [s] });
  await check('policy constraints mid', { mid: [CA(), ext('2.5.29.36', seq(tlv(0x80, Buffer.from([0]))), true)], leaf: [s] });
  await check('inhibit any', { ca: [CA(), ext('2.5.29.54', int(0), true)], leaf: [s] });
  await check('policy mappings', { mid: [CA(), ext('2.5.29.33', seq(seq(oid('1.2.3'), oid('1.2.4'))), true)], leaf: [s] });
  await check('unknown crit', { leaf: [s, ext('1.2.3.4', int(1), true)] });
  await check('ocsp nocheck', { leaf: [s, ext('1.3.6.1.5.5.7.48.1.5', tlv(5), true)] });
  await check('crldp crit', { leaf: [s, ext('2.5.29.31', seq(), true)] });
  await check('aki crit', { leaf: [s, ext('2.5.29.35', seq(), true)] });
  await check('tls feature crit', { leaf: [s, ext('1.3.6.1.5.5.7.1.24', seq(int(5)), true)] });
  await check('two bc', { leaf: [s, CA(), CA()] });
  await check('two san', { leaf: [s, san('b.org')] });
  await check('eku any', { leaf: [s, ext('2.5.29.37', seq(oid('2.5.29.37.0')), false)] });
  await check('eku ca any', { ca: [CA(), ext('2.5.29.37', seq(oid('2.5.29.37.0')), false)], leaf: [s] });
  await check('eku sgc', { leaf: [s, ext('2.5.29.37', seq(oid('2.16.840.1.113730.4.1')), false)] });
  await check('eku ms sgc mid', { mid: [CA(), ext('2.5.29.37', seq(oid('1.3.6.1.4.1.311.10.3.3')), false)], leaf: [s] });
  for (const r of results) console.log(r.join(' | '));
  // Here Node is less strict: these names stand for hosts that the authority must not have certificates for.
  results.length = 0;
  await N('san dot excl', undefined, ['example.com'], ['a.example.com.']);
  await N('san dot excl2', undefined, ['a.example.com'], ['a.example.com.']);
  await N('wild excl', undefined, ['a.example.com'], ['*.example.com']);
  await N('cn dot', undefined, ['example.com'], [], 'a.example.com.', 'a.example.com');
  await N('cn wild', undefined, ['example.com'], [], '*.example.com');
  if (process.versions.bode) for (const [what, client] of results) if (client !== 'UNSPECIFIED') throw new Error(`${what}: ${client}`);
})();
