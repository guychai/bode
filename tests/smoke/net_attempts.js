// What a socket says on its way to a connection, descriptors that the loop has already, points at infinity, and what TLS says without a suite. Node runs this file the same.
const assert = require('assert'), crypto = require('crypto'), fs = require('fs'), net = require('net'), path = require('path'), tls = require('tls'), { once } = require('events');
const certs = path.join(__dirname, 'certs'), key = fs.readFileSync(path.join(certs, 'rsa.key')), cert = fs.readFileSync(path.join(certs, 'rsa.pem'));
const ignore = (s) => s.on('error', () => {}); // some connections end while the other side still writes
const localhost = { address: '127.0.0.1', family: 4 };
const listening = async (server) => { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return server.address().port; };

async function attempts() {
  const server = net.createServer((s) => ignore(s).end()), port = await listening(server), blockList = new net.BlockList();
  blockList.addAddress('127.0.0.1');
  const lookup = (addresses) => (host, options, done) => process.nextTick(() => (options.all ? done(null, addresses) : done(null, addresses[0].address, addresses[0].family)));
  const say = async (options, onAttempt) => {
    const s = net.connect(options), heard = [];
    s.on('connectionAttempt', (...args) => { assert.deepStrictEqual(args, ['127.0.0.1', port, 4]); heard.push('attempt'); onAttempt?.(s); });
    s.on('connectionAttemptFailed', (address, p, family, err) => heard.push(['failed', address, p, family, err.code, s.connecting].join()));
    s.on('connect', () => heard.push('connect'));
    s.on('error', (err) => heard.push(err.code));
    s.resume();
    await new Promise((resolve) => s.on('close', resolve));
    return heard.join(' ');
  };
  const missing = path.join(__dirname, 'no such socket');
  assert.strictEqual(await say({ path: missing }), `failed,${missing},,,ENOENT,false ENOENT`);
  assert.strictEqual(await say({ port, host: '127.0.0.1' }), 'attempt connect');
  for (const more of [{ host: '127.0.0.1' }, { host: 'x.test', lookup: lookup([localhost]) }, { host: 'x.test', lookup: lookup([localhost, localhost]) }, { host: 'x.test', autoSelectFamily: false, lookup: lookup([localhost]) }]) {
    assert.strictEqual(await say({ port, blockList, ...more }), 'attempt ERR_IP_BLOCKED');
    assert.strictEqual(await say({ port, blockList, ...more }, (s) => s.destroy()), 'attempt');
  }
  // a local address that cannot be had comes before all of that
  assert.strictEqual(await say({ port, host: '127.0.0.1', blockList, localAddress: '127.0.0.1', localPort: port }), 'EADDRINUSE');
  server.close();
}

async function descriptors() {
  const first = net.createServer((s) => ignore(s).end('first')), port = await listening(first), second = net.createServer();
  second.listen({ fd: first._handle.fd });
  const err = await new Promise((resolve) => second.on('error', resolve));
  assert.deepStrictEqual([err.code, err.errno, err.syscall, err.message, second.listening], ['EEXIST', -17, 'listen', 'listen EEXIST: file already exists', false]);
  const client = net.connect(port, '127.0.0.1');
  assert.strictEqual(String((await once(client, 'data'))[0]), 'first');
  const open = ignore(net.connect(port, '127.0.0.1'));
  open.pause();
  await once(open, 'connect');
  open.resume();
  assert.throws(() => new net.Socket({ fd: first._handle.fd }), { code: 'EEXIST', syscall: 'open', message: 'open EEXIST' });
  open.destroy();
  first.close();
}

function infinity() {
  const zero = Buffer.alloc(1);
  for (const name of ['prime256v1', 'secp384r1', 'secp256k1']) {
    const ecdh = crypto.createECDH(name);
    ecdh.generateKeys();
    assert.throws(() => ecdh.computeSecret(zero), { code: 'ERR_CRYPTO_OPERATION_FAILED', message: 'Failed to compute ECDH key' });
    for (const none of [Buffer.alloc(0), Buffer.alloc(2), Buffer.alloc(65)]) assert.throws(() => ecdh.computeSecret(none), { code: 'ERR_CRYPTO_ECDH_INVALID_PUBLIC_KEY' });
    for (const format of ['compressed', 'uncompressed', 'hybrid']) assert.strictEqual(crypto.ECDH.convertKey(zero, name, undefined, 'hex', format), '00');
    // no key can be made of it
    assert.throws(() => crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: '', y: '' }, format: 'jwk' }));
  }
}

async function suites() {
  // a client that has none for its versions says so in an alert before any hello
  const raw = net.createServer(), rawPort = await listening(raw), client = tls.connect({ port: rawPort, host: '127.0.0.1', ciphers: 'PSK', maxVersion: 'TLSv1.2' });
  client.on('error', (err) => assert.strictEqual(err.code, 'ERR_SSL_NO_CIPHERS_AVAILABLE'));
  const [peer] = await once(raw, 'connection'), [alert] = await once(peer, 'data');
  assert.strictEqual(alert.toString('hex'), '15030100020250');
  raw.close();
  // and a server that hears anything but a hello first answers in the version of that
  const answer = async (options, first) => {
    const server = tls.createServer({ key, cert, ...options }), port = await listening(server), said = once(server, 'tlsClientError'), s = ignore(net.connect(port, '127.0.0.1'));
    if (typeof first === 'string') s.write(Buffer.from(first, 'hex')); else tls.connect({ socket: s, rejectUnauthorized: false, ...first }).on('error', () => {});
    const back = typeof first === 'string' ? (await once(s, 'data'))[0].toString('hex') : '', [err] = await said;
    server.close();
    s.destroy();
    return `${err.code} ${back}`;
  };
  assert.strictEqual(await answer({}, '15030100020250'), 'ERR_SSL_UNEXPECTED_MESSAGE 1503010002020a');
  assert.strictEqual(await answer({}, '14030300' + '0101'), 'ERR_SSL_UNEXPECTED_MESSAGE 1503030002020a');
  assert.strictEqual(await answer({}, '18030300' + '0101'), 'ERR_SSL_UNEXPECTED_MESSAGE 1503030002020a');
  for (const version of ['TLSv1.2', 'TLSv1.3']) assert.strictEqual(await answer({ ciphers: 'TLS_AES_128_GCM_SHA256', maxVersion: 'TLSv1.2' }, { minVersion: version }), 'ERR_SSL_NO_CIPHERS_AVAILABLE ');
  assert.strictEqual(await answer({ ciphers: 'PSK', maxVersion: 'TLSv1.2' }, { minVersion: 'TLSv1.2' }), 'ERR_SSL_NO_SHARED_CIPHER ');
  // of the groups a client names, those that its level lets it use count: the first of them for TLS 1.3, and before it no suite that needs one goes out without
  const server = tls.createServer({ key, cert, ciphers: 'DEFAULT:@SECLEVEL=0' }, (s) => ignore(s).end()).on('tlsClientError', () => {}), port = await listening(server);
  for (const [ecdhCurve, level, maxVersion, want] of [['P-256:P-521', 3, 'TLSv1.3', 'fine'], ['auto', 5, 'TLSv1.3', 'ERR_SSL_NO_SUITABLE_KEY_SHARE'], ['P-256', 4, 'TLSv1.3', 'ERR_SSL_NO_SUITABLE_GROUPS'],
    ['P-256:P-521', 4, 'TLSv1.3', 'fine'], ['P-256', 4, 'TLSv1.2', 'ERR_SSL_SSL/TLS_ALERT_HANDSHAKE_FAILURE']]) {
    const s = tls.connect({ port, host: '127.0.0.1', ecdhCurve, maxVersion, ciphers: `DEFAULT:@SECLEVEL=${level}`, rejectUnauthorized: false });
    const got = await new Promise((resolve) => { s.on('secureConnect', () => resolve('fine')).on('error', (e) => resolve(e.code)); });
    s.destroy();
    assert.deepStrictEqual([ecdhCurve, level, maxVersion, got], [ecdhCurve, level, maxVersion, want]);
  }
  server.close();
}
(async () => { infinity(); await attempts(); await descriptors(); await suites(); console.log('ok'); })();
