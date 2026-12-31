'use strict';
// How strong certificates have to be, how long the messages of a handshake may be, and what they cost when they come in very many pieces.
// The certificates in the folder certs are made for this test and good for nothing else. Node runs this file the same.
const assert = require('assert');
const fs = require('fs');
const net = require('net');
const path = require('path');
const tls = require('tls');
const { once } = require('events');

const read = (name) => fs.readFileSync(path.join(__dirname, 'certs', name));
const ca = read('root.pem'), key = read('leaf.key');

/** What both sides think of a certificate: the client of that of the server, and the server of that of the client. */
async function verdicts(own, client = {}) {
  const r = [];
  let server = tls.createServer(own, (s) => s.on('error', () => {}).end()).on('tlsClientError', () => {}).listen(0, '127.0.0.1');
  await once(server, 'listening');
  await new Promise((resolve) => {
    const s = tls.connect({ port: server.address().port, host: '127.0.0.1', servername: 'a.test', ca, ...client });
    s.on('secureConnect', () => { r.push('fine'); s.destroy(); }).on('error', (e) => r.push(e.message)).on('close', resolve);
  });
  server.close();
  server = tls.createServer({ key, cert: read('sha256.pem'), ca, requestCert: true, rejectUnauthorized: false }, (s) => { r.push(s.authorized); s.on('error', () => {}).destroy(); }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const s = tls.connect({ port: server.address().port, host: '127.0.0.1', rejectUnauthorized: false, ...own });
  s.on('error', () => {});
  await once(s, 'close').catch(() => {});
  server.close();
  return r;
}
async function signatures() {
  const weak = 'CA signature digest algorithm too weak';
  assert.deepStrictEqual(await verdicts({ key, cert: read('sha256.pem') }), ['fine', true]);
  assert.deepStrictEqual(await verdicts({ key, cert: read('pss_sha256.pem') }), ['fine', true]);
  // Such certificates can be shown; whether that is enough is for the other side to say. The hash of RSA-PSS is in its parameters.
  for (const name of ['sha1', 'pss_sha1', 'ripemd160']) assert.deepStrictEqual([name, ...await verdicts({ key, cert: read(`${name}.pem`) })], [name, weak, false]);
  assert.deepStrictEqual(await verdicts({ key, cert: read('pss_sha1.pem') }, { ciphers: `${tls.DEFAULT_CIPHERS}:@SECLEVEL=0` }), ['fine', false]);
  assert.throws(() => tls.createSecureContext({ key, cert: Buffer.concat([read('sha256.pem'), read('small.pem')]) }), { code: 'ERR_SSL_CA_KEY_TOO_SMALL' });
  assert.deepStrictEqual(await verdicts({ key: read('brainpool.key'), cert: read('brainpool.pem') }), ['fine', true]);
}

/** Sends the bytes to a server and gives what it says of them. */
async function refusal(bytes) {
  const server = tls.createServer({ key, cert: read('sha256.pem') }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const s = net.connect(server.address().port, '127.0.0.1').on('error', () => {});
  s.write(bytes);
  const [err] = await once(server, 'tlsClientError');
  s.destroy();
  server.close();
  return err.code;
}
/** Which of several revocation lists counts, for whom, and which count for nobody. With the space the root is one that may not sign lists. */
async function lists() {
  const all = JSON.parse(read('lists.json')), own = { key, cert: read('sha256.pem') };
  const server = tls.createServer(own, (s) => s.on('error', () => {}).end()).on('tlsClientError', () => {}).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const none = 'UNABLE_TO_GET_CRL', gone = 'CERT_REVOKED';
  for (const [names, want] of [
    ['none', 'fine'], ['none ', 'UNSPECIFIED'], ['revoked', gone], ['removed', 'fine'],
    // the newest counts, or the first of two from the same time, but one that has expired only when there is no other
    ['none newerRevoked', gone], ['newerRevoked none', gone], ['revoked newerNone', 'fine'], ['none revoked', 'fine'], ['revoked none', gone], ['pastRevoked none', 'fine'], ['pastRevoked', gone],
    // lists for one kind of certificate, from one place, for some reasons, or signed with another key under the same name
    ['usersNone', 'fine'], ['usersRevoked', gone], ['authoritiesRevoked', none], ['pointNone', none], ['reasonsNone', none], ['otherKey', none], ['otherKey revoked', gone], ['authoritiesRevoked none', 'fine'],
    // one with something critical in it that is not understood comes last; what the root says of itself is not asked
    ['odd', 'UNSPECIFIED'], ['odd revoked', gone], ['rootRevoked', 'fine'],
  ]) {
    const s = tls.connect({ port: server.address().port, host: '127.0.0.1', servername: 'a.test', ca: names === 'none ' ? ca : all.signer, crl: names.trim().split(' ').map((x) => all[x]) });
    const got = await new Promise((resolve) => { s.on('secureConnect', () => resolve('fine')).on('error', (e) => resolve(e.code)); });
    s.destroy();
    assert.deepStrictEqual([names, got], [names, want]);
  }
  server.close();
}
const head = (type, n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); b[0] = type; return b; };
const record = (data) => Buffer.concat([Buffer.from([22, 3, 1, data.length >> 8, data.length & 255]), data]);
async function messages() {
  // what cannot be right is refused at once, not when all of it is there
  assert.strictEqual(await refusal(record(head(1, 140000))), 'ERR_SSL_EXCESSIVE_MESSAGE_SIZE');
  assert.strictEqual(await refusal(record(head(16, 1000))), 'ERR_SSL_UNEXPECTED_MESSAGE');
  // a hello with each byte in a record of its own: four times as long, it costs three to four times as much. (Once all that had come was copied for each piece: 7 to 11 times.)
  const cost = async (n) => {
    const hello = Buffer.concat([head(1, n), Buffer.alloc(n)]), pieces = Buffer.alloc(6 * hello.length);
    for (let i = 0; i < hello.length; i++) pieces.set([22, 3, 1, 0, 1, hello[i]], 6 * i);
    const before = process.cpuUsage();
    assert.strictEqual(await refusal(pieces), 'ERR_SSL_LENGTH_MISMATCH');
    const { user, system } = process.cpuUsage(before);
    return (user + system) / 1000;
  };
  const least = async (n) => Math.min(await cost(n), await cost(n), await cost(n));
  const quarter = await least(32750), whole = await least(131000);
  if (!process.env.BODE_GC) assert.ok(whole < 6 * quarter + 20, `${whole} ms, and ${quarter} ms for a quarter of it`);
}
/** Keys both sides had before: names that are asked for, and tickets, which must not be taken for names. */
async function keysFromElsewhere() {
  const psk = Buffer.alloc(16, 7), ciphers = 'PSK+HIGH:TLS_AES_128_GCM_SHA256', names = [];
  for (const maxVersion of ['TLSv1.2', 'TLSv1.3']) {
    const isNew = maxVersion === 'TLSv1.3', seen = [];
    // it has a key for every name
    const server = tls.createServer({ ciphers, maxVersion, pskCallback: (socket, name) => { names.push(name); return psk; } }, (s) => { seen.push(s.isSessionReused(), s.getSharedSigalgs().length > 0); s.end('x'); }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    let session, tickets = 0, asked = 0;
    for (let i = 0; i < 2; i++) {
      const s = tls.connect({ port: server.address().port, host: '127.0.0.1', ciphers, session, checkServerIdentity() { asked++; }, pskCallback: () => ({ identity: 'me', psk }) });
      s.on('session', (x) => { session = x; tickets++; }).on('secureConnect', () => seen.push(s.isSessionReused())).resume();
      await once(s, 'close');
    }
    assert.deepStrictEqual(seen.sort(), isNew ? [false, false, true, true, true, true] : [false, false, false, true, true, true]);
    assert.deepStrictEqual([tickets, asked], isNew ? [1, 0] : [1, 1]);
    server.close();
  }
  assert.deepStrictEqual([...new Set(names)], ['me']);
}
/** A client that takes up a session is sent no certificate again, and shows none. */
async function comingBack() {
  for (const maxVersion of ['TLSv1.2', 'TLSv1.3']) {
    const server = tls.createServer({ key, cert: read('sha256.pem'), maxVersion }, (s) => s.on('error', () => {}).end('x')).listen(0, '127.0.0.1'), seen = [];
    await once(server, 'listening');
    for (let session, i = 0; i < 2; i++) {
      const s = tls.connect({ port: server.address().port, host: '127.0.0.1', servername: 'a.test', ca, session });
      s.on('session', (x) => { session = x; }).on('secureConnect', () => seen.push(s.isSessionReused(), s.authorized, s.getPeerCertificate().serialNumber, s.getPeerX509Certificate()?.serialNumber)).resume();
      await once(s, 'close');
    }
    assert.deepStrictEqual(seen, [false, true, '02', '02', true, true, undefined, undefined]);
    assert.throws(() => server.setTicketKeys(Buffer.alloc(47)), { code: 'ERR_INTERNAL_ASSERTION' });
    server.close();
  }
  assert.throws(() => new tls.TLSSocket().setSession(5), { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'Session must be a buffer' });
}
/** The connection comes before its sessions, no key is longer than HKDF can make, and what is stapled must be bytes. */
async function details() {
  const server = tls.createServer({ key, cert: read('sha256.pem') }).listen(0, '127.0.0.1'), seen = [];
  await once(server, 'listening');
  server.on('secureConnection', (s) => { seen.push('connection'); s.on('error', () => {}); }).on('newSession', (id, session, done) => { seen.push('session'); done(); }).on('tlsClientError', (e) => seen.push(e.code));
  const o = { port: server.address().port, host: '127.0.0.1', servername: 'a.test', ca };
  let s = tls.connect(o);
  await once(s, 'session');
  assert.deepStrictEqual(seen, ['connection', 'session', 'session']);
  // also when the connection is ended as soon as it is there
  const brief = tls.createServer({ key, cert: read('sha256.pem') }, (c) => c.on('error', () => {}).end()).listen(0, '127.0.0.1');
  let sessions = 0;
  brief.on('newSession', (id, session, done) => { sessions++; done(); });
  await once(brief, 'listening');
  await once(tls.connect({ ...o, port: brief.address().port }).resume(), 'close');
  brief.close();
  await once(brief, 'close');
  assert.strictEqual(sessions, 2);
  assert.strictEqual(s.exportKeyingMaterial(4000, 'x').length, 4000);
  assert.throws(() => s.exportKeyingMaterial(70000, 'x'), { code: 'ERR_SSL_INTERNAL_ERROR' });
  s.destroy();
  server.on('OCSPRequest', (cert, issuer, done) => done(null, 'text'));
  s = tls.connect({ ...o, requestOCSP: true });
  await new Promise((resolve) => { s.on('error', resolve); });
  assert.strictEqual(seen[3], 'ERR_INVALID_ARG_TYPE');
  server.close();
}

/** Whoever writes a context, a socket or a server to a log writes no key and no secret with it. */
async function logs() {
  const crypto = require('crypto'), { inspect } = require('util');
  const ticketKeys = crypto.randomBytes(48), secrets = [Buffer.from(crypto.createPrivateKey(key).export({ format: 'jwk' }).d, 'base64url')];
  const ways = [(b) => b.toString('hex'), (b) => b.toString('base64'), (b) => `${[...b]}`, (b) => [...b.subarray(0, 16)].map((x) => x.toString(16).padStart(2, '0')).join(' ')];
  const quiet = (what, thing, more = []) => {
    const plain = (k, v) => (typeof v === 'bigint' || k === 'server' || k === '_server' ? undefined : v);
    const shown = [JSON.stringify(thing, plain), inspect(thing), ...[false, true].map((all) => inspect(thing, { depth: 12, showHidden: all, getters: all, maxArrayLength: Infinity }))];
    for (const secret of [...secrets, ...more]) for (const way of ways) shown.forEach((text, i) => assert.ok(!text.includes(way(secret)), `${what} ${i}`));
  };
  quiet('context', tls.createSecureContext({ key, cert: read('sha256.pem'), ticketKeys }), [ticketKeys.subarray(16), ticketKeys.subarray(16, 32)]);
  const server = tls.createServer({ key, cert: read('sha256.pem') }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const accepted = once(server, 'secureConnection');
  const socket = tls.connect({ port: server.address().port, host: '127.0.0.1', servername: 'a.test', ca });
  socket.on('keylog', (line) => secrets.push(Buffer.from(`${line}`.trim().split(' ')[2], 'hex')));
  await once(socket, 'secureConnect');
  const [other] = await accepted;
  assert.ok(secrets.length > 4);
  quiet('client', socket);
  quiet('accepted', other);
  quiet('server', server);
  other.end();
  socket.end().resume();
  server.close();
  for (const own of [crypto.createECDH('prime256v1'), crypto.getDiffieHellman('modp14')]) { own.generateKeys(); quiet('exchange', own, [own.getPrivateKey()]); }
}

(async () => {
  await details();
  await comingBack();
  await signatures();
  await lists();
  await messages();
  await keysFromElsewhere();
  await logs();
  console.log('ok');
})();
