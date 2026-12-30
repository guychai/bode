'use strict';
// Where connections go to and come from: names with several addresses, own ports, the permission model, local sockets and datagram groups. Node runs this file the same.
const assert = require('assert');
const dgram = require('dgram');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { once } = require('events');

const HOST = '127.0.0.1', OTHER = '127.0.0.2';
const lookup = (...all) => (host, options, cb) => cb(null, all.map((address) => ({ address, family: net.isIP(address) })));

/** The events of a connection, with the codes of errors. */
async function events(options) {
  const list = [], s = net.connect({ host: 'h.test', ...options });
  for (const name of ['connectionAttempt', 'connectionAttemptFailed', 'connect']) s.on(name, (address, port, family, e) => list.push([name, address, e?.code].filter(Boolean).join(' ')));
  s.on('data', (d) => list.push(String(d))).on('error', (e) => list.push([e.code, ...(e.errors ?? []).map((x) => `${x.syscall} ${x.code}`)].join(' ')));
  await new Promise((resolve) => { s.on('close', resolve); });
  return [list, s.autoSelectFamilyAttemptedAddresses];
}

if (process.argv[2] === 'restricted') {
  // With --permission and without --allow-net nothing gets out, however the name is looked up.
  (async () => {
    const port = Number(process.argv[3]), denied = 'ERR_ACCESS_DENIED';
    assert.deepStrictEqual((await events({ port, lookup: lookup(HOST) }))[0].at(-1), denied);
    const [several] = await events({ port, lookup: lookup(OTHER, HOST) });
    assert.strictEqual(several.at(-1), 'ERR_ACCESS_DENIED connect ERR_ACCESS_DENIED connect ERR_ACCESS_DENIED');
    assert.ok(!several.includes('connect'));
    assert.throws(() => new net.BoundSocket({ port: 0 }), { code: denied });
    assert.throws(() => new net.BoundSocket({ path: '\0bode' }), { code: denied });
    console.log('restricted');
  })();
} else (async () => {
  let wanted;
  const server = net.createServer((s) => s.end(s.remotePort === wanted ? 'its own port' : 'some port')).listen(0, HOST);
  await once(server, 'listening');
  const { port } = server.address();

  // each address once, and from the port that was asked for
  const free = net.createServer().listen(0, HOST);
  await once(free, 'listening');
  wanted = free.address().port;
  free.close();
  await once(free, 'close');
  let [list, tried] = await events({ port, localPort: wanted, lookup: lookup(OTHER, OTHER, HOST) });
  assert.deepStrictEqual(list, [`connectionAttemptFailed ${OTHER} ECONNREFUSED`, `connectionAttempt ${HOST}`, 'connect', 'its own port']);
  assert.deepStrictEqual(tried, [`${OTHER}:${port}`, `${HOST}:${port}`]);
  [list] = await events({ port, localPort: port, lookup: lookup(HOST, OTHER) });
  assert.deepStrictEqual(list, ['EADDRINUSE bind EADDRINUSE bind EADDRINUSE']);
  const blockList = new net.BlockList();
  blockList.addAddress(OTHER);
  [list, tried] = await events({ port, blockList, lookup: lookup(OTHER, HOST) });
  assert.deepStrictEqual([list.at(-1), tried], ['some port', [`${HOST}:${port}`]]);

  const { status, stdout, stderr } = spawnSync(process.execPath, ['--permission', '--allow-fs-read=*', __filename, 'restricted', port], { encoding: 'utf8' });
  assert.deepStrictEqual([status, stdout], [0, 'restricted\n'], stderr);
  server.close();

  // Local sockets: who may use them, and the server hears of a connection before the client does.
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-net-')), place = path.join(folder, 's');
  for (const [options, mode] of [[{ readableAll: true }, 0o444], [{ writableAll: true }, 0o222], [{ readableAll: true, writableAll: true }, 0o666]]) {
    const local = net.createServer().listen({ path: place, ...options });
    await once(local, 'listening');
    assert.strictEqual(fs.statSync(place).mode & 0o777, mode);
    local.close();
    await once(local, 'close');
  }
  for (const where of [[place], [0, HOST]]) {
    const order = [], both = net.createServer((s) => { order.push('server'); s.on('data', () => order.push('server reads')).end('hi'); }).listen(...where);
    await once(both, 'listening');
    const s = net.connect(typeof both.address() === 'string' ? { path: place } : { port: both.address().port, host: HOST });
    s.on('connect', () => order.push('client')).on('data', () => order.push('client reads')).end('ho');
    await once(s, 'close');
    both.close();
    await once(both, 'close');
    assert.deepStrictEqual(order, ['server', 'client', 'client reads', 'server reads']);
  }
  const file = fs.openSync(__filename, 'r');
  assert.throws(() => new net.Socket({ fd: file }), { code: 'ERR_INVALID_FD_TYPE', message: 'Unsupported fd type: FILE' });
  fs.closeSync(file);
  fs.rmSync(folder, { recursive: true });

  // Groups of datagrams: the kernel says what does not fit the socket.
  const u = dgram.createSocket('udp4').bind(0, HOST);
  await once(u, 'listening');
  assert.throws(() => u.setMulticastTTL(-1), { code: 'EINVAL' });
  assert.throws(() => u.setMulticastInterface(''), { code: 'EINVAL' });
  assert.throws(() => u.setMulticastInterface('::1'), { code: 'ENOPROTOOPT' });
  assert.throws(() => u.addMembership('ff02::1'), { code: 'ENOPROTOOPT' });
  u.close();
  console.log('ok');
})();
