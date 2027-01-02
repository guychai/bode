// Chains of certificates: thousands of names and constraints are not all compared, and one that is damaged is not left out in silence.
const c = require('crypto'), tls = require('tls'), { once } = require('events');
const der = (tag, ...parts) => {
  const b = Buffer.concat(parts), n = b.length;
  return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 129, n] : [tag, 130, n >> 8, n & 255]), b]);
};
const oid = (hex) => der(6, Buffer.from(hex, 'hex')), nameOf = (s) => der(0x30, der(0x31, der(0x30, oid('550403'), der(12, Buffer.from(s)))));
const alg = der(0x30, oid('2a8648ce3d040302')), time = der(0x30, der(0x17, Buffer.from('250101000000Z')), der(0x17, Buffer.from('400101000000Z')));
const { publicKey, privateKey } = c.generateKeyPairSync('ec', { namedCurve: 'P-256' }), spki = publicKey.export({ type: 'spki', format: 'der' });
const make = (subject, issuer, serial, ...extensions) => {
  const tbs = der(0x30, der(0xa0, Buffer.from([2, 1, 2])), der(2, Buffer.from([serial])), alg, nameOf(issuer), time, nameOf(subject), spki, der(0xa3, der(0x30, ...extensions)));
  const b64 = der(0x30, tbs, alg, der(3, Buffer.from([0]), c.sign('sha256', tbs, privateKey))).toString('base64');
  return `-----BEGIN CERTIFICATE-----\n${b64.replace(/.{64}/g, '$&\n').trim()}\n-----END CERTIFICATE-----\n`;
};
const list = (n, f) => Array.from({ length: n }, (_, i) => f(i.toString(36))), critical = Buffer.from([1, 1, 255]);
const names = (n) => der(0x30, oid('551d11'), der(4, der(0x30, ...list(n, (i) => der(0x82, Buffer.from('n' + i))))));
const excluded = (n, more = []) => der(0x30, oid('551d1e'), critical, der(4, der(0x30, der(0xa1, ...list(n, (i) => der(0x30, der(0x82, Buffer.from('.x' + i)))), ...more))));
const authority = der(0x30, oid('551d13'), critical, der(4, der(0x30, critical)));
const root = make('root', 'root', 9, authority), key = privateKey.export({ type: 'pkcs8', format: 'pem' });
const connect = async (chain) => {
  const server = tls.createServer({ key, cert: chain.join('') }).listen(0);
  await once(server, 'listening');
  const socket = tls.connect({ port: server.address().port, ca: root, servername: 'n5', rejectUnauthorized: false }), from = performance.now();
  await once(socket, 'secureConnect');
  const r = { time: performance.now() - from, said: `${socket.authorized} ${socket.authorizationError ?? null}` };
  socket.destroy(); server.close();
  return r;
};
// The time is compared with that of two chains which have only one of the long lists each: so it must not grow with the product of both, on any machine and in any mode of the
// engine. Each is tried three times at most, and the shortest time counts.
const MOST = 25;
const attempt = async (what, n, m, ...more) => {
  const chain = (long, m, ...rest) => [make('leaf', 'ca', 1, names(long)), make('ca', 'root', 2, authority, excluded(m, ...rest))];
  const chains = [chain(n, m, ...more), chain(n, 10), chain(10, m)], best = [Infinity, Infinity, Infinity], slow = () => !(best[0] < (best[1] + best[2]) * MOST);
  let said;
  for (let i = 0; i < 3 && slow(); i++) for (const [k, one] of chains.entries()) {
    const r = await connect(one);
    if (k === 0) said = r.said;
    best[k] = Math.min(best[k], r.time);
  }
  console.log(what, said, slow() ? 'slow' : 'in time');
};
(async () => {
  await attempt('few', 10, 10);
  await attempt('one that is excluded', 10, 10, [der(0x30, der(0x82, Buffer.from('n7')))]);
  await attempt('many', 3000, 300);
  await attempt('too many', 3500, 4500);
  const leaf = make('leaf', 'ca', 1, names(10)), ca = make('ca', 'root', 2, authority);
  for (const [what, cert] of Object.entries({
    whole: leaf + ca, 'a text behind': leaf + ca + 'text', 'a key behind': leaf + ca + key, 'an empty line': leaf + ca.replace('\n-----END', '\n\n-----END'),
    'an end that is missing': leaf + ca.slice(0, 300), 'the first': leaf.replace('\n-----END', '\n\n-----END') + ca,
  })) {
    let r = 'taken';
    try { tls.createSecureContext({ key, cert }); } catch { r = 'refused'; }
    console.log(what, r);
  }
})();
