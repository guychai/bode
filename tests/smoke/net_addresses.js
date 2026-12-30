'use strict';
// Block lists over both families of addresses, addresses in the short forms of the C library, names that no host has, and the checks of
// options in net, dgram and streams. Node runs this file the same.
const assert = require('assert');
const dgram = require('dgram');
const dns = require('dns');
const net = require('net');
const { BlockList, SocketAddress } = net;

function lists() {
  // an address of IPv4 is also the one of IPv6 that stands for it
  const check = (fill) => { const b = new BlockList(); fill(b); return [b.check('1.2.3.4'), b.check('::ffff:1.2.3.4', 'ipv6'), b.check('::1', 'ipv6')]; };
  assert.deepStrictEqual(check((b) => b.addSubnet('::', 0, 'ipv6')), [true, true, true]);
  assert.deepStrictEqual(check((b) => b.addSubnet('0.0.0.0', 0)), [true, true, false]);
  assert.deepStrictEqual(check((b) => b.addSubnet('::ffff:1.0.0.0', 104, 'ipv6')), [true, true, false]);
  assert.deepStrictEqual(check((b) => b.addSubnet('::ffff:2.0.0.0', 104, 'ipv6')), [false, false, false]);
  assert.deepStrictEqual(check((b) => b.addRange('::', 'ffff::', 'ipv6')), [false, true, true]);
  assert.deepStrictEqual(check((b) => b.addRange('::ffff:1.0.0.0', '::ffff:2.0.0.0', 'ipv6')), [true, true, false]);
  assert.deepStrictEqual(check((b) => b.addAddress('::ffff:1.2.3.4', 'ipv6')), [true, true, false]);

  const b = new BlockList();
  b.addAddress('1.1.1.1');
  b.addRange('1.0.0.0', '2.0.0.0');
  b.addSubnet('1.9.9.9', 8);
  b.addSubnet('10.0.0.0', 8);
  b.addAddress(new SocketAddress({ address: '1.1.1.1', port: 5 }));
  b.addAddress('::ffff:1.1.1.1', 'ipv6');
  assert.deepStrictEqual(b.rules, ['Address: IPv6 ::ffff:1.1.1.1', 'Subnet: IPv4 10.0.0.0/8', 'Subnet: IPv4 1.9.9.9/8', 'Range: IPv4 1.0.0.0-2.0.0.0']);
  assert.strictEqual(b.size, 4);
  b.removeSubnet('1.9.9.9', 8);
  b.removeAddress('1.1.1.1');
  b.removeRange('1.0.0.0', '2.0.0.0');
  assert.deepStrictEqual([b.rules, b.check('1.1.1.1'), b.check('10.1.1.1'), b.check('::ffff:a01:101', 'IPv6')], [['Subnet: IPv4 10.0.0.0/8'], false, true, true]);
  assert.throws(() => b.addRange('2.0.0.0', '1.0.0.0'), /must come before end\. Received SocketAddress/);
  assert.throws(() => new SocketAddress({ address: 'x' }), { code: 'ERR_INVALID_ADDRESS', message: 'Invalid socket address' });
  const copy = structuredClone(b);
  assert.deepStrictEqual(copy.rules, b.rules);
}

const lookup = (name, options = {}) => new Promise((resolve) => dns.lookup(name, { all: true, ...options }, (err, found) => resolve(err ? err.code : found.map((a) => a.address).join())));
async function names() {
  const forms = { '127.1': '127.0.0.1', '0x7f000001': '127.0.0.1', '2130706433': '127.0.0.1', '0177.0.0.01': '127.0.0.1', '01.2.3.4': '1.2.3.4', '1.65535': '1.0.255.255', ['x'.repeat(256)]: 'EINVAL' };
  for (const [name, address] of Object.entries(forms)) assert.strictEqual(await lookup(name), address, name);
  assert.strictEqual(await lookup('127.1', { family: 6 }), 'EAI_ADDRFAMILY');
  assert.strictEqual(await lookup('127.1', { family: 6, hints: dns.V4MAPPED }), '::ffff:127.0.0.1');

  // names that hosts cannot have are not asked for, and an escaped one is known again in the answer
  let asked = 0;
  const server = dgram.createSocket('udp4');
  server.on('message', (m, { port, address }) => { asked++; const answer = Buffer.from(m); answer[2] = 0x81; answer[3] = 0x83; server.send(answer, port, address); });
  await new Promise((resolve) => server.bind(0, '127.0.0.1', resolve));
  const resolver = new dns.Resolver({ tries: 1, timeout: 5000 });
  resolver.setServers([`127.0.0.1:${server.address().port}`]);
  const ask = (name) => new Promise((resolve) => resolver.resolve4(name, (err) => resolve(err.code)));
  assert.deepStrictEqual([await ask('a b.test'), await ask('a(.test'), asked], ['EBADNAME', 'EBADNAME', 0]);
  assert.deepStrictEqual([await ask('a_b.test'), await ask('a\\b.test'), await ask('A\\098.test.'), asked], ['ENOTFOUND', 'ENOTFOUND', 'ENOTFOUND', 3]);
  server.close();
}

async function options() {
  const { Duplex, Readable, Writable } = require('stream');
  for (const make of [() => new Duplex({ signal: 5 }), () => new Readable({ signal: 5 }), () => new Writable({ signal: 5 }), () => net.connect({ port: 1, signal: 5 })]) assert.throws(make, { code: 'ERR_INVALID_ARG_TYPE' });
  assert.throws(() => new Duplex({ highWaterMark: -1 }), /'options\.readableHighWaterMark' is invalid/);
  assert.throws(() => new net.Socket({ blockList: 5 }), { code: 'ERR_INVALID_ARG_TYPE' });
  assert.throws(() => net.createServer({ blockList: {} }), { code: 'ERR_INVALID_ARG_TYPE' });
  assert.throws(() => new net.Socket({ typeOfService: 256 }), { code: 'ERR_OUT_OF_RANGE' });
  assert.throws(() => new net.Socket({ fd: 99999 }), { code: 'ERR_INVALID_FD_TYPE', message: 'Unsupported fd type: UNKNOWN' });
  const failure = (...args) => new Promise((resolve) => net.createServer().on('error', resolve).listen(...args));
  assert.strictEqual((await failure(0, '192.0.2.1')).message, 'listen EADDRNOTAVAIL: address not available 192.0.2.1');
  const { code, port, address } = await failure('/nowhere/at/all');
  assert.deepStrictEqual([code, port, address], ['EACCES', -1, '/nowhere/at/all']);
}

(async () => {
  lists();
  await names();
  await options();
  console.log('ok');
})();
