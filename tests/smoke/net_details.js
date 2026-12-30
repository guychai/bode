'use strict';
// Small things of the network modules that programs can see: what NODE_DEBUG prints, when ticks run in http2, the groups a socket of
// UDP is in, what a TLS socket says of its connection, and long text of strangers. Node runs this file the same.
const assert = require('assert');
const { spawnSync } = require('child_process');
const { once } = require('events');

if (process.argv[2] === 'talk') {
  const http = require('http');
  const server = http.createServer((q, r) => r.end('x')).listen(0, '127.0.0.1', () => {
    http.get({ port: server.address().port, host: '127.0.0.1' }, (r) => r.resume().on('end', () => { server.close(); server.closeAllConnections(); }));
  });
  return;
}

function debugLines() {
  const lines = (NODE_DEBUG) => spawnSync(process.execPath, [__filename, 'talk'], { env: { ...process.env, NODE_DEBUG, NODE_NO_WARNINGS: '' }, encoding: 'utf8' }).stderr;
  const http = lines('http');
  assert.strictEqual(http.split("environment variable to 'http' can expose").length, 2, http); // said once, though several modules print
  for (const what of ['createConnection 127.0.0.1:', 'SERVER new http connection', 'AGENT incoming response!']) assert.match(http, new RegExp(`^HTTP \\d+: .*${what}`, 'm'));
  const net = lines('NET');
  for (const what of ['setupListenHandle 127.0.0.1 0 4', 'bind to 127.0.0.1', 'connect: attempting to connect to 127.0.0.1:\\d+ \\(addressType: 4\\)', 'onconnection', 'afterConnect', 'destroy', 'SERVER: emit close']) assert.match(net, new RegExp(`^NET \\d+: ${what}`, 'm'));
  assert.doesNotMatch(net, /can expose/);
  assert.strictEqual(lines(''), '');
}

/** What a program calls inside a callback of http2 returns before any tick runs, whatever it brings about. */
async function ticksOfHttp2() {
  const http2 = require('http2');
  const server = http2.createServer().listen(0, '127.0.0.1');
  const seen = [];
  const calm = (name, call) => { let ticked = false; process.nextTick(() => { ticked = true; }); call(); seen.push([name, ticked]); };
  server.on('stream', (stream) => {
    stream.on('error', () => {});
    calm('respond', () => stream.respond({ ':status': 200 }));
    calm('write', () => stream.write('a'));
    calm('close', () => stream.close(8));
  });
  // The session calls its own destroy() once the other side has said that it goes.
  server.on('session', (session) => { const { destroy } = session; session.destroy = (...args) => calm('end of the session', () => destroy.apply(session, args)); });
  await once(server, 'listening');
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  const request = client.request();
  request.on('error', () => {});
  request.on('response', () => calm('close of the client', () => request.close(8)));
  request.resume();
  await once(request, 'close');
  const last = client.request();
  last.on('error', () => {});
  last.on('response', () => { client.close(); calm('destroy', () => client.destroy()); });
  await once(last, 'close');
  const quiet = http2.connect(`http://127.0.0.1:${server.address().port}`);
  await once(quiet, 'remoteSettings');
  quiet.close();
  await once(quiet, 'close');
  server.close();
  await once(server, 'close');
  assert.deepStrictEqual(seen.filter(([, ticked]) => ticked), []);
  assert.ok(seen.length >= 8, String(seen));
}

async function groups() {
  const dgram = require('dgram');
  const socket = dgram.createSocket('udp6').bind(0);
  await once(socket, 'listening');
  assert.throws(() => socket.addMembership('nothing'), { code: 'EINVAL', syscall: 'addMembership' });
  assert.throws(() => socket.dropMembership('224.0.0.114'), { code: 'EADDRNOTAVAIL', syscall: 'dropMembership' });
  socket.close();
}

/** The signature schemes that both sides know, on the side of the client too, and the version before and after the handshake. */
async function schemes() {
  const fs = require('fs'), path = require('path'), tls = require('tls');
  const keys = path.join(__dirname, '../../third_party/node/test/fixtures/keys');
  if (!fs.existsSync(keys)) return;
  const own = { key: fs.readFileSync(path.join(keys, 'agent1-key.pem')), cert: fs.readFileSync(path.join(keys, 'agent1-cert.pem')) };
  for (const version of ['TLSv1.2', 'TLSv1.3']) {
    const server = tls.createServer({ ...own, maxVersion: version, requestCert: true, rejectUnauthorized: false }, (s) => s.end()).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const socket = tls.connect({ port: server.address().port, host: '127.0.0.1', rejectUnauthorized: false, sigalgs: 'RSA-PSS+SHA256:RSA+SHA384', ...own });
    assert.strictEqual(socket.getProtocol(), 'TLSv1.3');
    await once(socket, 'secureConnect');
    assert.strictEqual(socket.getProtocol(), version);
    assert.deepStrictEqual(socket.getSharedSigalgs(), ['RSA-PSS+SHA256', 'RSA+SHA384']);
    socket.resume();
    await once(socket, 'close');
    server.close();
  }
}

/** Boundaries of forms, names of blobs and numbers of DNS queries that somebody could foresee would let them forge; and answers that are no answers. */
async function unforeseen() {
  const { random } = Math;
  Math.random = () => 0.5;
  try {
    const boundary = (form = new FormData()) => { form.set('a', 'b'); return new Response(form).headers.get('content-type'); }, form = new FormData();
    assert.strictEqual(boundary(form), boundary(form));
    assert.notStrictEqual(boundary(), boundary());
    const url = () => { const u = URL.createObjectURL(new Blob(['x'])); URL.revokeObjectURL(u); return u; };
    assert.match(url(), /^blob:nodedata:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.notStrictEqual(url(), url());

    const server = require('dgram').createSocket('udp4').bind(0, '127.0.0.1'), numbers = new Set();
    await once(server, 'listening');
    server.on('message', (query, from) => {
      numbers.add(query.readUInt16BE(0));
      const end = query.indexOf(0, 12) + 5; // the header and the question
      const answer = (last) => { const m = Buffer.concat([query.subarray(0, end), Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 9, 0, 4, 10, 0, 0, last])]); m.writeUInt16BE(0x8180, 2); m.writeUInt16BE(1, 4); m.writeUInt16BE(1, 6); m.fill(0, 8, 12); return m; };
      const number = answer(1), name = answer(2), type = answer(3), other = answer(5);
      number.writeUInt16BE((query.readUInt16BE(0) + 1) & 0xffff, 0);
      name[13] ^= 1;
      type[end - 3] = 28;
      other[end - 1] = 3;
      for (const m of [number, name, type, other, answer(4)]) server.send(m, from.port, from.address);
    });
    const resolver = new (require('dns').promises.Resolver)({ timeout: 2000, tries: 1 });
    resolver.setServers([`127.0.0.1:${server.address().port}`]);
    for (let i = 0; i < 5; i++) assert.deepStrictEqual(await resolver.resolve4('host.test'), ['10.0.0.4']);
    assert.ok(numbers.size > 1);
    server.close();
  } finally { Math.random = random; }
}

/** Text of strangers with very many spaces inside: what trims it must not start over at each. */
function manySpaces() {
  const spaces = ' '.repeat(200000), start = process.cpuUsage();
  assert.strictEqual(new Headers({ a: ` \r\nx${spaces}y\t` }).get('a'), `x${spaces}y`);
  assert.strictEqual(new URL(`\0 http://a/${spaces}x \x1f`).pathname, `/${'%20'.repeat(200000)}x`);
  assert.strictEqual(require('url').parse(`\ufeff http://a/${spaces}x\xa0`).path, `/${'%20'.repeat(200000)}x`);
  assert.strictEqual(new (require('util').MIMEType)(`text/html; a=b${spaces}c`).params.get('a'), `b${spaces}c`);
  assert.throws(() => new TextDecoder(`utf-8${spaces}x`), { code: 'ERR_ENCODING_NOT_SUPPORTED' });
  const { user } = process.cpuUsage(start);
  if (!process.env.BODE_GC) assert.ok(user < 3e6, `${user} µs`);
}
/** One long name in an answer that thousands of records point at: it is no name, and must not be read each time. */
async function longNames() {
  const server = require('net').createServer().listen(0, '127.0.0.1'), udp = require('dgram').createSocket('udp4');
  await once(server, 'listening');
  const { port } = server.address(), bound = await new Promise((resolve) => { udp.once('error', () => resolve(false)).bind(port, '127.0.0.1', () => resolve(true)); });
  if (!bound) { server.close(); return; } // somebody else has that port
  let labels;
  const reply = (query, flags) => { const m = Buffer.from(query.subarray(0, query.indexOf(0, 12) + 5)); m.writeUInt16BE(flags, 2); m.fill(0, 6, 12); return m; };
  udp.on('message', (query, from) => udp.send(reply(query, 0x8380), from.port, from.address)); // too long for a datagram: ask over TCP
  server.on('connection', (socket) => socket.on('error', () => {}).once('data', (d) => {
    const head = reply(d.subarray(2), 0x8180), long = Buffer.from(`${'='.concat('a'.repeat(61)).repeat(labels)}\0`, 'latin1'); // "=" is 61, the length of a label
    const at = head.length + 12, first = Buffer.concat([Buffer.from([0xc0, 12, 0xff, 0, 0, 1, 0, 0, 0, 1, long.length >> 8, long.length & 255]), long]);
    const record = Buffer.from([0xc0 | (at >> 8), at & 255, 0, 1, 0, 1, 0, 0, 0, 9, 0, 4, 10, 0, 0, 1]), n = 3000;
    head.writeUInt16BE(n + 1, 6);
    const all = Buffer.concat([Buffer.alloc(2), head, first, ...Array(n).fill(record)]);
    all.writeUInt16BE(all.length - 2);
    socket.write(all);
  }));
  const resolver = new (require('dns').promises.Resolver)({ timeout: 20000, tries: 1 });
  resolver.setServers([`127.0.0.1:${port}`]);
  labels = 4;
  assert.strictEqual((await resolver.resolve4('host.test')).length, 3000);
  labels = 250;
  const start = process.cpuUsage();
  await assert.rejects(resolver.resolve4('host.test'), { code: 'EBADRESP' });
  if (!process.env.BODE_GC) assert.ok(process.cpuUsage(start).user < 700e3);
  server.close();
  udp.close();
}

/** A NUL in the value of a header does not make other headers of its rest: such a message is refused. */
async function nulls() {
  const http2 = require('http2'), seen = [];
  const values = ['a\0b', 'a\0\0x-admin\0yes\0\0', ['a', 'b\u0100c'], '\0', 'a\0', 'a\0\u0100\u0100'];
  const server = http2.createServer((q, r) => {
    seen.push(q.headers['x-n']);
    assert.ok(!('x-admin' in q.headers));
    r.stream.on('error', () => {});
    if (q.url !== '/') r.setHeader('x-a', values[q.url.slice(1)]);
    r.setHeader('x-last', 'z');
    r.end();
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  const ask = async (headers) => { const q = client.request(headers).resume(); return (await once(q, 'response'))[0]; };
  const refused = { code: 'ERR_HTTP2_STREAM_ERROR', message: /NGHTTP2_PROTOCOL_ERROR/ };
  for (const [i, value] of values.entries()) {
    await assert.rejects(ask({ ':path': '/', 'x-n': 'bad', 'x-a': value, 'x-b': 'z' }), refused);
    // Node takes a NUL at the end of a sensitive value for the mark that it is one, and loses the header after it
    if (process.versions.bode || !`${value}`.endsWith('\0')) await assert.rejects(ask({ ':path': '/', 'x-a': value, 'x-n': 'bad', [http2.sensitiveHeaders]: ['x-a'] }), refused);
    await assert.rejects(ask({ ':path': `/${i}`, 'x-n': `${i}` }), refused);
  }
  assert.strictEqual((await ask({ ':path': '/', 'x-n': 'end' }))['x-last'], 'z');
  assert.deepStrictEqual(seen, [...values.map((_, i) => `${i}`), 'end']);
  client.close();
  server.close();
}

/** Handles do not lead back to whoever has them, but by symbols: programs write their sockets and servers to logs as JSON. */
async function asJson() {
  const net = require('net'), server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const accepted = once(server, 'connection'), socket = net.connect(server.address().port, '127.0.0.1');
  assert.ok(JSON.stringify(socket));
  const [other] = await accepted;
  other.write(Buffer.alloc(3e7, 'secret'));
  for (const one of [server, socket, other]) assert.strictEqual(JSON.parse(JSON.stringify(one)).allowHalfOpen, false);
  assert.ok(JSON.stringify(other).length < 1e4);
  assert.strictEqual(process._getActiveHandles().filter((x) => x === server || x === socket || x === other).length, 3);
  socket.destroy();
  other.destroy();
  server.close();
}

(async () => {
  debugLines();
  manySpaces();
  await ticksOfHttp2();
  await groups();
  await unforeseen();
  await longNames();
  await nulls();
  await asJson();
  await schemes();
  console.log('ok');
})();
