'use strict';
// What a client and a server of TLS say when somebody in the middle changes their messages: the codes of both ends, as Node has them. And what the hellos of both consist of.
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const tls = require('tls');
const { Duplex } = require('stream');

const read = (name) => fs.readFileSync(path.join(__dirname, 'certs', name)), key = read('rsa.key'), cert = read('rsa.pem');
const kCipher = 'ECDHE-RSA-AES128-GCM-SHA256';

/** Two ends of a line in one program. A record goes through change(side, number, record), side 0 is the client; it gives what arrives instead, or null for the end of the line. stuck(): even that is no end. */
function line(change, stuck) {
  const held = [Buffer.alloc(0), Buffer.alloc(0)], count = [0, 0];
  const cut = (i) => setImmediate(() => { if (!ends[i].destroyed && !ends[i].over) { ends[i].over = true; ends[i].push(null); } });
  // where something is missing both wait: a line where nothing goes any more is cut
  let quiet = 0;
  const pass = (i, b) => {
    clearTimeout(quiet);
    quiet = setTimeout(() => { cut(0); cut(1); quiet = setTimeout(stuck, 100); }, 200);
    held[i] = Buffer.concat([held[i], b]);
    while (held[i].length >= 5 && held[i].length >= 5 + held[i].readUInt16BE(3)) {
      const n = 5 + held[i].readUInt16BE(3), out = change(i, count[i]++, Buffer.from(held[i].subarray(0, n))), to = ends[1 - i];
      held[i] = held[i].subarray(n);
      if (out === null) cut(1 - i); else if (!to.destroyed && !to.over) to.push(out);
    }
  };
  const ends = [0, 1].map((i) => new Duplex({
    read() {}, final(done) { cut(1 - i); done(); }, destroy(e, done) { cut(1 - i); done(); },
    write(b, encoding, done) { pass(i, b); setImmediate(done); }, writev(list, done) { pass(i, Buffer.concat(list.map((x) => x.chunk))); setImmediate(done); },
  }));
  return ends;
}
function connect(version, change, more = {}, serverMore = {}, stuck = () => {}) {
  const ends = line(change, stuck), limits = { minVersion: version, maxVersion: version, ...(version === 'TLSv1.2' && { ciphers: kCipher }), ecdhCurve: 'P-256' };
  const server = new tls.TLSSocket(ends[1], { isServer: true, key, cert, rejectUnauthorized: false, ...limits, ...serverMore });
  return [tls.connect({ socket: ends[0], servername: 'a.test', ca: cert, ...limits, ...more }), server];
}
/** How both ends come to theirs: the first error of each, or `ok`. */
const play = (version, change, more, serverMore) => new Promise((resolve) => {
  const said = ['', ''], sides = connect(version, change, more, serverMore, () => sides.forEach((s, i) => { if (!s.destroyed) { said[i] += ' open'; s.destroy(); } }));
  let open = 2;
  sides.forEach((s, i) => {
    s.on(i ? 'secure' : 'secureConnect', () => { said[i] ||= 'ok'; s.end(i ? 'answer' : 'question'); });
    s.on('data', () => {});
    s.on('end', () => s.end());
    s.on('error', (e) => { said[i] = (said[i] ? `${said[i]}, ` : '') + e.code.replace('ERR_SSL_', ''); });
    s.on('close', () => { if (--open === 0) setImmediate(() => resolve(said.join(' | '))); });
  });
});

/** Puts `body` into a record of one handshake message, in the place of the `n` bytes at `at`. */
function put(b, at, n, body) {
  const r = Buffer.concat([b.subarray(0, at), body, b.subarray(at + n)]);
  r.writeUInt16BE(r.length - 5, 3);
  r.writeUIntBE(r.length - 9, 6, 3);
  return r;
}
/** Where the parts of a hello are. */
function parts(b) {
  const client = b[5] === 1, p = { id: 43 };
  p.suites = p.id + 1 + b[p.id];
  p.compression = p.suites + 2 + (client ? b.readUInt16BE(p.suites) : 0);
  p.block = p.compression + 1 + (client ? b[p.compression] : 0);
  p.list = [];
  for (let at = p.block + 2; at < b.length; at += 4 + b.readUInt16BE(at + 2)) p.list.push({ id: b.readUInt16BE(at), at, end: at + 4 + b.readUInt16BE(at + 2) });
  return p;
}
const bytes = (...n) => Buffer.from(n), extension = (id, body) => Buffer.concat([bytes(id >> 8, id & 255, body.length >> 8, body.length & 255), body]);
/** Another list of extensions. */
function extend(b, change) {
  const p = parts(b), all = Buffer.concat(change(p.list.map((x) => b.subarray(x.at, x.end)), p.list.map((x) => x.id)));
  return put(b, p.block, b.length - p.block, Buffer.concat([bytes(all.length >> 8, all.length & 255), all]));
}
const instead = (id, body) => (b) => extend(b, (list, ids) => list.map((x, i) => (ids[i] === id ? extension(id, body) : x)));
const also = (id, body) => (b) => extend(b, (list) => [extension(id, body), ...list]);
const at = (n, value) => (b) => { b[n] = value; return b; };
const name = (text) => instead(0, Buffer.concat([bytes(0, text.length + 3, 0, 0, text.length), Buffer.from(text)]));
const suites = (...list) => (b) => { const p = parts(b); return put(b, p.suites, p.compression - p.suites, bytes(0, list.length, ...list)); };
const before = (...record) => (b) => Buffer.concat([bytes(...record), b]);
const alert = (level, what) => () => bytes(21, 3, 3, 0, 2, level, what);

/** Changes of the first record of the client, and of the first of the server. */
const kClientHello = {
  'nothing': (b) => b,
  'a name with a zero': name('a\0b'), 'no name in the list': name(''), 'a name of another kind': (b) => at(parts(b).list.find((x) => x.id === 0).at + 6, 1)(b),
  'no suites': suites(), 'an odd list of suites': suites(0xc0, 0x2f, 0), 'only suites nobody has': suites(0xee, 0xee),
  'no compression method': (b) => put(b, parts(b).compression, 2, bytes(0)), 'only some compression': (b) => at(parts(b).compression + 1, 1)(b),
  'the block of extensions one short': (b) => at(parts(b).block + 1, b[parts(b).block + 1] - 1)(b), 'a session id too long': at(43, 33),
  'an extension twice': (b) => extend(b, (list) => [...list, list[0]]), 'an extension that no client sends': also(48, bytes()), 'one that nobody knows': also(0x4a4a, bytes(1)),
  'a list of groups that is cut': instead(10, bytes(0, 4, 0, 23)), 'a list of schemes that is empty': instead(13, bytes(0, 0)), 'only schemes nobody has': instead(13, bytes(0, 2, 0xee, 0xee)),
  'version 2.0': (b) => { b[9] = 2; return b; }, 'version 3.0': at(10, 0), 'version 3.4': at(10, 4), 'version 9.9': (b) => { b[9] = 9; return b; },
  'another type of message': at(5, 3), 'a type that nobody knows': at(5, 99), 'an empty record before': before(22, 3, 1, 0, 0), 'a record of no kind': at(0, 99), 'a record too long': (b) => { b.writeUInt16BE(20000, 3); return b; },
  'a request in plain text': () => Buffer.from('GET / HTTP/1.1\r\n\r\n'), 'the end of the line': () => null, 'a fatal end': alert(2, 0), 'an end': alert(1, 0), 'a warning': alert(1, 90), 'an alert of no level': alert(9, 40), 'an alert nobody knows': alert(2, 200),
};
const kServerHello = {
  'version 1.3': at(9, 1), 'version 0.3': at(9, 0), 'version 2.255': (b) => at(10, 255)(at(9, 2)(b)), 'version 3.0': at(10, 0), 'version 3.1': at(10, 1), 'version 3.2': at(10, 2), 'version 3.4': at(10, 4), 'version 9.3': at(9, 9), 'compression': (b) => at(parts(b).compression, 1)(b), 'a suite nobody has': (b) => at(parts(b).suites, 0xee)(b), 'another suite': (b) => { const p = parts(b).suites; b[p] = 0; b[p + 1] = 60; return b; },
  'a session id too long': (b) => put(b, 43, 1 + b[43], Buffer.concat([bytes(33), Buffer.alloc(33)])), 'cut off': (b) => put(b, 20, b.length - 20, bytes()), 'one byte more': (b) => put(b, b.length, 0, bytes(0)),
  'an extension twice': (b) => extend(b, (list) => [...list, list[0]]), 'one nobody asked for': also(16, bytes(0, 2, 1, 97)), 'one of another place': also(45, bytes()), 'one that nobody knows': also(0x4a4a, bytes()),
  'another type of message': at(5, 11), 'an empty record before': before(22, 3, 3, 0, 0), 'a record of no kind': at(0, 99), 'a record of data': before(23, 3, 3, 0, 1, 0), 'version 3.1 of the record': at(2, 1), 'version 2 of the record': (b) => { b[1] = 2; return b; },
  'the end of the line': () => null, 'a fatal end': alert(2, 0), 'an end': alert(1, 0), 'no such name': alert(2, 112), 'an alert of no level': alert(9, 40), 'an alert nobody knows': alert(2, 200),
};
const kOther = {
  // of TLS 1.2 only: [side, record, change]
  'a point without its curve': [1, 2, (b) => { b[13 + 64] ^= 1; return b; }], 'a point of no form': [1, 2, at(13, 5)], 'another curve': [1, 2, at(11, 25)], 'a kind of curve nobody has': [1, 2, at(9, 1)], 'a point that is cut': [1, 2, at(12, 64)],
  'no certificates': [1, 1, (b) => put(b, 9, b.length - 9, bytes(0, 0, 0))], 'lengths of certificates': [1, 1, at(11, 0)],
  'something in the end of the hello': [1, 3, (b) => put(b, 9, 0, bytes(0))], 'no end of the hello': [1, 3, () => Buffer.alloc(0)],
  'a point of the client': [0, 1, (b) => { b[b.length - 1] ^= 1; return b; }], 'its form': [0, 1, at(10, 5)], 'its point cut off': [0, 1, (b) => put(b, 9, b.length - 9, bytes(1, 4))], 'its point in the short form': [0, 1, (b) => put(b, 9, 66, Buffer.concat([bytes(33, 2 + (b[74] & 1)), b.subarray(11, 43)]))],
  'two bytes for the change of ciphers': [0, 2, () => bytes(20, 3, 3, 0, 2, 1, 1)], 'another byte': [0, 2, at(5, 2)], 'an empty one before': [0, 2, before(20, 3, 3, 0, 0)], 'no change of ciphers': [0, 2, () => Buffer.alloc(0)], 'data after it': [0, 2, (b) => Buffer.concat([b, bytes(23, 3, 3, 0, 1, 0)])],
  'a damaged end': [0, 3, (b) => { b[20] ^= 1; return b; }], 'too short an end': [0, 3, () => bytes(22, 3, 3, 0, 3, 1, 2, 3)],
};

/** After a client offered a share of X25519 only, a server of P-256 asks for another hello: [side, record, change]. */
const kRetry = {
  'nothing': [0, 9, null], 'version 1.3 in the request': [1, 0, at(9, 1)], 'version 3.0 in it': [1, 0, at(10, 0)], 'version 3.4 in it': [1, 0, at(10, 4)], 'a record of no kind after it': [0, 1, at(0, 99)], 'an alert after it': [0, 2, alert(2, 40)], 'an empty record after it': [0, 2, before(22, 3, 3, 0, 0)], 'data after it': [0, 2, before(23, 3, 3, 0, 1, 0)],
  'another record version': [0, 2, at(2, 9)], 'the same hello without its share': [0, 2, (b) => extend(b, (list, ids) => list.filter((x, i) => ids[i] !== 51))], 'no suites': [0, 2, suites()],
  'an old version in the second hello of the server': [1, 2, at(9, 0)], 'another one chosen': [1, 2, instead(43, bytes(3, 3))], 'none chosen': [1, 2, (b) => extend(b, (list, ids) => list.filter((x, i) => ids[i] !== 43))],
  'another suite in it': [1, 2, (b) => { const p = parts(b).suites; b[p + 1] = b[p + 1] === 2 ? 1 : 2; return b; }], 'a suite nobody has in it': [1, 2, (b) => at(parts(b).suites, 0xee)(b)], 'no share in it': [1, 2, (b) => extend(b, (list, ids) => list.filter((x, i) => ids[i] !== 51))],
  'the request twice': [1, 0, (b) => Buffer.concat([b, b])], 'something behind the second hello of the server': [1, 2, (b) => { const r = Buffer.concat([b, bytes(8, 0, 0, 2, 0, 0)]); r.writeUInt16BE(r.length - 5, 3); return r; }],
  'another random': [0, 2, (b) => { b[20] ^= 1; return b; }],
};
const kEmpty = { 'an empty alert': [1, 1, before(21, 3, 3, 0, 0)], 'an empty message': [1, 1, before(22, 3, 3, 0, 0)], 'an empty record of data': [1, 1, before(23, 3, 3, 0, 0)] };
/** What is damaged in the key of a certificate, by how far it is from its end. */
const kKey = { 'the kind of its key': -286, 'the tag of its number': -266, 'the tag of its exponent': -5 };

/** What both hellos hold: extensions with their lengths, in the order that they have. */
async function hellos(version, more, serverMore) {
  const got = [];
  await play(version, (i, n, b) => { if (n === 0) { const p = parts(b); got.push(p.list.map((x) => `${x.id}:${x.end - x.at - 4}`).join(' ')); } return b; }, more, serverMore);
  return got;
}
/** The hello of a server that goes on with a session. */
/** A session, and what a second connection needs to go on with it. */
async function begun(version) {
  const same = { secureContext: tls.createSecureContext({ key, cert, minVersion: version, maxVersion: version, ecdhCurve: 'P-256' }) };
  const session = await new Promise((resolve) => {
    const [c, s] = connect(version, (i, n, b) => b, {}, same);
    c.once('session', (x) => { resolve(x); setImmediate(() => { c.destroy(); s.destroy(); }); }).resume();
    s.resume();
  });
  return [{ session }, same];
}
const resumedHello = async (version) => (await hellos(version, ...await begun(version)))[1];
/** Is there a ticket? Without `sessionIdContext` a server that asks for certificates gives none, as nothing would say whose policy a session was made under. */
const ticket = (version, serverMore) => new Promise((resolve) => {
  const [c, s] = connect(version, (i, n, b) => b, {}, serverMore);
  let sessions = 0;
  c.on('session', () => { sessions++; }).on('secureConnect', () => setTimeout(() => { resolve([c.getTLSTicket() !== undefined, sessions]); c.destroy(); s.destroy(); }, 20)).resume();
  s.resume();
});

/** Where bode says something else than Node, on purpose. */
const kOwn = {
  // the alert comes in a record of a version that there is, not of the one that the client called itself
  '1.2 client: version 2.0': 'TLSV1_ALERT_PROTOCOL_VERSION | VERSION_TOO_LOW', '1.2 client: version 3.0': 'TLSV1_ALERT_PROTOCOL_VERSION | VERSION_TOO_LOW',
  '1.3 client: version 2.0': 'TLSV1_ALERT_PROTOCOL_VERSION | BAD_LEGACY_VERSION', '1.3 client: version 3.0': 'TLSV1_ALERT_PROTOCOL_VERSION | BAD_LEGACY_VERSION',
  // a client has to end the connection (RFC 8446, section 4.2); OpenSSL passes over what it does not know, and the end of the handshake tells
  '1.2 server: one that nobody knows': 'UNSOLICITED_EXTENSION | ', '1.3 server: one that nobody knows': 'UNSOLICITED_EXTENSION | ',
  // OpenSSL has an error, goes on all the same, and tells of it once the connection stands
  '1.3 server: version 2 of the record': 'WRONG_VERSION_NUMBER | ',
  // the second hello has to be the first one but for its shares (RFC 8446, section 4.1.2)
  '1.3 another hello: another random': 'ECONNRESET | BAD_EXTENSION',
};

(async () => {
  const got = { __proto__: null };
  for (const version of ['TLSv1.2', 'TLSv1.3']) {
    const short = version.slice(4), one = async (what, side, record, change) => { got[`${short} ${what}`] = await play(version, (i, n, b) => (i === side && n === record ? change(b) : b)); };
    for (const [what, change] of Object.entries(kClientHello)) await one(`client: ${what}`, 0, 0, change);
    for (const [what, change] of Object.entries(kServerHello)) await one(`server: ${what}`, 1, 0, change);
    if (short === '1.2') for (const [what, [side, record, change]] of Object.entries(kOther)) await one(what, side, record, change);
    got[`${short} hellos`] = await hellos(version);
    got[`${short} hello for a session`] = await resumedHello(version);
    got[`${short} hellos with ALPN`] = await hellos(version, { ALPNProtocols: ['a', 'b'], requestOCSP: true }, { ALPNProtocols: ['b'] });
    for (const [what, o] of Object.entries({ 'nothing': {}, 'certificates': { requestCert: true }, 'certificates, with a context': { requestCert: true, sessionIdContext: 'x' } })) got[`${short} ticket, asks for ${what}`] = await ticket(version, o);
  }
  const plain = { ciphers: 'AES128-GCM-SHA256' }, asks = { requestCert: true }, schemes = (list) => (b) => { const n = 10 + b[9]; return put(b, n, 2 + b.readUInt16BE(n), bytes(0, list.length, ...list)); };
  for (const what of ['compression', 'another suite']) got[`1.2 a session goes on, with ${what}`] = await play('TLSv1.2', (i, n, b) => (i === 1 && n === 0 ? kServerHello[what](b) : b), ...await begun('TLSv1.2'));
  got['1.2 a key that decrypts, and only schemes of other keys'] = await play('TLSv1.2', (i, n, b) => (i === 0 && n === 0 ? instead(13, bytes(0, 2, 4, 3))(b) : b), plain, plain);
  for (const [what, list] of Object.entries({ 'no schemes': [], 'an odd list of schemes': [4, 1, 4], 'schemes nobody has': [0xee, 0xee] })) got[`1.2 the server asks for a certificate, with ${what}`] = await play('TLSv1.2', (i, n, b) => (i === 1 && n === 3 ? schemes(list)(b) : b), { key, cert }, asks);
  got['1.2 hello without curves'] = (await hellos('TLSv1.2', { ciphers: 'AES128-SHA' }, { ciphers: 'AES128-SHA' }))[0];
  const spki = new crypto.X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
  const change = ([side, record, f]) => (i, n, b) => (i === side && n === record ? f(b) : b);
  for (const [what, how] of Object.entries(kRetry)) got[`1.3 another hello: ${what}`] = await play('TLSv1.3', change(how), { ecdhCurve: 'X25519:P-256' });
  for (const [what, how] of Object.entries(kEmpty)) got[`1.3 ${what}`] = await play('TLSv1.3', change(how));
  for (const [what, body] of Object.entries({ 'of another group, and cut': bytes(0, 29, 0, 9, 1), 'cut': bytes(0, 23, 0, 9, 1), 'of no length': bytes(0, 23, 0, 0) })) got[`1.3 a share of the server ${what}`] = await play('TLSv1.3', change([1, 0, instead(51, body)]));
  for (const [what, n] of Object.entries(kKey)) {
    const f = (b) => { const p = b.indexOf(spki); assert(p > 0); b[p + spki.length + n] ^= 1; return b; };
    got[`1.2 in the certificate of the server ${what}`] = await play('TLSv1.2', change([1, 1, f]), { rejectUnauthorized: false });
    got[`1.2 in the certificate of the client ${what}`] = await play('TLSv1.2', change([0, 1, f]), { key, cert }, asks);
  }
  if (process.argv[2] === 'print') { console.log(JSON.stringify(got, null, 1)); return; }
  const want = JSON.parse(fs.readFileSync(path.join(__dirname, 'tls_damaged.txt'), 'utf8'));
  if (process.versions.bode) Object.assign(want, kOwn);
  assert.deepStrictEqual({ ...got }, want);
  console.log('ok');
})();
