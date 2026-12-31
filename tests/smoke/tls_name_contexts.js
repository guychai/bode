// Whom a server trusts when a name has a context of its own: one with a certificate counts alone, and does not borrow the authorities of the server.
// And curves that are written out in a certificate, with which it could have another base point, are refused in a chain.
'use strict';
const c = require('crypto'), tls = require('tls');
const len = (n) => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]));
const tlv = (tag, ...p) => { const b = Buffer.concat(p.map((x) => (typeof x === 'string' ? Buffer.from(x, 'latin1') : x))); return Buffer.concat([Buffer.from([tag]), len(b.length), b]); };
const seq = (...p) => tlv(0x30, ...p), oct = (...p) => tlv(4, ...p), bool = tlv(1, Buffer.from([255])), int = (n) => tlv(2, Buffer.from([n]));
const oid = (text) => { const [a, b, ...rest] = text.split('.').map(Number), out = [a * 40 + b]; for (const n of rest) { const part = [n & 127]; for (let m = n >>> 7; m > 0; m >>>= 7) part.unshift((m & 127) | 128); out.push(...part); } return tlv(6, Buffer.from(out)); };
const name = (cn) => seq(...(cn === '' ? [] : [tlv(0x31, seq(oid('2.5.4.3'), tlv(12, cn)))]));
const ext = (id, value, critical = false) => seq(oid(id), ...(critical ? [bool] : []), oct(value));
const CA = (path) => ext('2.5.29.19', seq(bool, ...(path === undefined ? [] : [int(path)])), true);
const san = (...list) => ext('2.5.29.17', seq(...list.map((n) => (Array.isArray(n) ? tlv(0x87, Buffer.from(n)) : tlv(0x82, n)))));
const key = () => c.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const caKey = key(), leafKey = key();
let serial = 1;
function make(subject, issuer, pub, priv, exts) {
  const alg = seq(oid('1.2.840.10045.4.3.2'));
  const tbs = seq(tlv(0xa0, int(2)), int(++serial), alg, name(issuer), seq(tlv(0x17, '200101000000Z'), tlv(0x17, '490101000000Z')), name(subject), pub.export({ type: 'spki', format: 'der' }), ...(exts.length ? [tlv(0xa3, seq(...exts))] : []));
  return `-----BEGIN CERTIFICATE-----\n${seq(tbs, alg, tlv(3, Buffer.from([0]), c.sign('sha256', tbs, priv))).toString('base64').replace(/.{1,64}/g, '$&\n')}-----END CERTIFICATE-----\n`;
}
const pem = (k) => k.export({ type: 'pkcs8', format: 'pem' });
/** What the client thinks of the server, and the server of the client. */
async function run(what, given, client) {
  const { name, ...options } = given, server = tls.createServer({ requestCert: true, rejectUnauthorized: false, ...options });
  if (name) server.addContext('a.example.com', name);
  const seen = new Promise((done) => {
    server.on('secureConnection', (s) => { done(s.authorizationError ?? 'fine'); s.on('error', () => {}); s.end(); });
    server.on('tlsClientError', (e) => done(e.code));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const thinks = await new Promise((done) => {
    const s = tls.connect({ port: server.address().port, host: '127.0.0.1', servername: 'a.example.com', rejectUnauthorized: false, ...client }, () => { const e = s.authorizationError; done(e?.code ?? e ?? 'fine'); s.resume(); s.end(); });
    s.on('error', (e) => done(e.code));
  });
  console.log(`${what} | ${thinks} | ${await seen}`);
  server.close();
}
(async () => {
  const other = key(), names = [san('a.example.com')], own = { key: pem(leafKey.privateKey) };
  const root = make('root', 'root', caKey.publicKey, caKey.privateKey, [CA()]), stranger = make('stranger', 'stranger', other.publicKey, other.privateKey, [CA()]);
  const leaf = make('x', 'root', leafKey.publicKey, caKey.privateKey, names), strange = make('x', 'stranger', leafKey.publicKey, other.privateKey, names);
  const server = { ...own, cert: leaf };
  const written = c.generateKeyPairSync('ec', { namedCurve: 'P-256', paramEncoding: 'explicit', privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const publicKey = c.createPublicKey(written.publicKey), privateKey = c.createPrivateKey(written.privateKey);
  for (const maxVersion of ['TLSv1.2', 'TLSv1.3']) {
    for (const [who, cert] of [['known', leaf], ['strange', strange]]) for (const [ofServer, ca] of [['root', { ca: root }], ['none', {}]]) {
      const contexts = { 'cert': server, 'cert, root': { ...server, ca: root }, 'cert, stranger': { ...server, ca: stranger }, 'cert, partial': { ...server, allowPartialTrustChain: true }, 'nothing': {}, 'stranger': { ca: stranger } };
      for (const [has, name] of Object.entries(contexts)) await run(`${maxVersion}, ${who} client, ca of the server: ${ofServer}, name has: ${has}`, { ...server, ...ca, maxVersion, name }, { ...own, cert, ca: root });
    }
    const sameOnBothSides = (what, it) => run(`${maxVersion}, curve written out in the ${what}`, { ...it, maxVersion }, it);
    await sameOnBothSides('leaf', { cert: make('x', 'root', publicKey, caKey.privateKey, names), key: written.privateKey, ca: root });
    await sameOnBothSides('root', { cert: make('x', 'root', leafKey.publicKey, privateKey, names), ...own, ca: make('root', 'root', publicKey, privateKey, [CA()]) });
    await sameOnBothSides('middle', { cert: make('x', 'mid', leafKey.publicKey, privateKey, names) + make('mid', 'root', publicKey, caKey.privateKey, [CA()]), ...own, ca: root });
  }
})();
