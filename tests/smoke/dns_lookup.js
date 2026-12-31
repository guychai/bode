// A lookup asks as the C library does: both families and all search domains through one socket, a new one after an error, and TCP for what was cut.
// (The library's own list of name servers is replaced, as only the system can change /etc/resolv.conf.)
'use strict';
if (process.argv[2] !== 'child') {
  const { status, stdout, stderr } = require('child_process').spawnSync(process.execPath, ['--expose-internals', __filename, 'child'], { encoding: 'utf8' });
  require('assert').deepStrictEqual([status, stdout, stderr], [0, `\
here  127.0.0.9 here.one.test/1 here.one.test/28 sockets: 1
both.test  127.0.0.7,::1 both.test/1 both.test/28 sockets: 1
missing  ENOTFOUND getaddrinfo ENOTFOUND missing missing.one.test/1 missing.one.test/28 missing.two.test/1 missing.two.test/28 missing/1 missing/28 sockets: 1
missing { family: 4 } ENOTFOUND getaddrinfo ENOTFOUND missing missing.one.test/1 missing.two.test/1 missing/1 sockets: 1
large.test { family: 4 } 40 large.test/1 large.test/1 sockets: 2
here  127.0.0.9 here.one.test/1 here.one.test/28 sockets: 1
missing.  ENOTFOUND getaddrinfo ENOTFOUND missing. missing/1 missing/28 sockets: 1
here 127.0.0.9
both.test 127.0.0.7
`, '']);
  return;
}
const dgram = require('dgram'), net = require('net');
const names = { 'here.one.test': { 1: [[127, 0, 0, 9]] }, 'both.test': { 1: [[127, 0, 0, 7]], 28: [[...Array(15).fill(0), 1]] }, 'large.test': { 1: Array.from({ length: 40 }, (_, i) => [127, 0, 1, i + 1]) } };
const asked = [];
function answer(q, cut) {
  let at = 12;
  const labels = [];
  while (q[at] !== 0) { labels.push(q.latin1Slice(at + 1, at + 1 + q[at])); at += q[at] + 1; }
  const name = labels.join('.'), type = q.readUInt16BE(at + 1), found = names[name]?.[type] ?? [], short = cut && found.length > 20;
  const head = Buffer.from(q.subarray(0, at + 5));
  head[2] = short ? 0x83 : 0x81; head[3] = names[name] ? 0x80 : 0x83;
  head.writeUInt16BE(short ? 0 : found.length, 6);
  return [name, type, Buffer.concat([head, ...(short ? [] : found).map((ip) => Buffer.from([0xc0, 12, 0, type, 0, 1, 0, 0, 0, 9, 0, ip.length, ...ip]))])];
}
let server, overTcp;
const udp = () => dgram.createSocket('udp4', (q, from) => { const [name, type, reply] = answer(q, true); asked.push([name, type, from.port]); server.send(reply, from.port, from.address); });
const tcp = () => net.createServer((c) => { c.on('data', (d) => { const [name, type, reply] = answer(d.subarray(2)); asked.push([name, type, 'tcp']); c.end(Buffer.concat([Buffer.from([reply.length >> 8, reply.length & 255]), reply])); }); });
/** Both at one port: which is free for datagrams need not be so for connections. */
async function listen() {
  for (;;) {
    server = udp(); overTcp = tcp();
    await new Promise((done) => server.bind(0, '127.0.0.1', done));
    if (await new Promise((done) => overTcp.on('error', () => done(false)).listen(server.address().port, '127.0.0.1', () => done(true)))) return;
    server.close();
  }
}
listen().then(async () => {
  const closed = dgram.createSocket('udp4');
  await new Promise((done) => closed.bind(0, '127.0.0.1', done));
  const dead = closed.address().port;
  closed.close();
  const config = require('internal/dns/config');
  let servers = [['127.0.0.1', server.address().port]];
  config.resolvConf = () => ({ servers, search: ['one.test', 'two.test'], ndots: 1, timeout: 1e6, attempts: 2 }); // (nothing here may wait for that)
  const dns = require('dns/promises');
  const show = async (name, options) => {
    asked.length = 0;
    const result = await dns.lookup(name, { all: true, ...options }).then((l) => (l.length > 3 ? l.length : l.map((a) => a.address).sort().join()), (e) => `${e.code} ${e.message}`);
    console.log(name, options ?? '', result, asked.map(([name, type]) => `${name}/${type}`).sort().join(' '), `sockets: ${new Set(asked.map((a) => a[2])).size}`);
  };
  await show('here');
  await show('both.test');
  await show('missing');
  await show('missing', { family: 4 });
  await show('large.test', { family: 4 });
  servers = [['127.0.0.1', dead], ...servers];
  await show('here'); // the first server refuses each question
  await show('missing.');
  for (const r of await Promise.all(['here', 'both.test'].map(async (name) => `${name} ${(await dns.lookup(name, 4)).address}`))) console.log(r);
  server.close(); overTcp.close();
});
