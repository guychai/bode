// DNS over TCP, after an answer that has no room in a datagram: servers that are silent, send rubbish, or answer something else first.
const dgram = require('dgram'), dns = require('dns'), net = require('net');

const question = (m) => { let at = 12; while (m[at]) at += m[at] + 1; return m.subarray(12, at + 5); };
function message(m, flags, address) {
  const head = Buffer.alloc(12);
  m.copy(head, 0, 0, 2);
  head.writeUInt16BE(flags, 2);
  head[5] = 1; head[7] = address ? 1 : 0;
  return Buffer.concat([head, question(m), Buffer.from(address ? [0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 5, 0, 4, ...address] : [])]);
}
const framed = (m) => Buffer.concat([Buffer.from([m.length >> 8, m.length & 255]), m]);
const good = (m) => framed(message(m, 0x8180, [1, 2, 3, 4]));
const other = (m) => { const out = framed(message(m, 0x8180, [6, 6, 6, 6])); out[2] ^= 1; return out; };
const modes = {
  'an answer': (socket, m) => socket.write(good(m)),
  'in pieces': async (socket, m) => { for (const byte of good(m)) { socket.write(Buffer.from([byte])); await new Promise(setImmediate); } },
  'another first': (socket, m) => { socket.write(other(m)); socket.write(good(m)); },
  'silence': () => {},
  'nothing in it': (socket) => socket.write(Buffer.from([0, 0])),
  'too short': (socket) => socket.write(Buffer.from([0, 3, 1, 2, 3])),
  'the end': (socket) => socket.end(),
  'refused': (socket, m) => socket.write(framed(message(m, 0x8185))),
  'truncated again': (socket, m) => socket.write(framed(message(m, 0x8380))),
};

/** A name server on one port for datagrams and streams. */
async function serve(answer) {
  for (;;) {
    const udp = dgram.createSocket('udp4'), sockets = new Set();
    udp.on('message', (m, from) => udp.send(message(m, 0x8380), from.port, from.address));
    const tcp = net.createServer((socket) => { sockets.add(socket); socket.setNoDelay().on('error', () => {}).on('data', (m) => answer(socket, m.subarray(2))); });
    await new Promise((done) => udp.bind(0, '127.0.0.1', done));
    const { port } = udp.address();
    const listens = await new Promise((done) => tcp.on('error', () => done(false)).listen(port, '127.0.0.1', () => done(true)));
    if (listens) return { port, close() { udp.close(); tcp.close(); for (const socket of sockets) socket.destroy(); } };
    udp.close();
  }
}
(async () => {
  for (const [name, answer] of Object.entries(modes)) {
    const server = await serve(answer);
    const resolver = new dns.promises.Resolver({ timeout: name === 'silence' || name === 'nothing in it' ? 50 : 5000, tries: 2 });
    resolver.setServers([`127.0.0.1:${server.port}`]);
    console.log(`${name}: ${await resolver.resolve4('a.example').then(String, (err) => err.code)}`);
    server.close();
  }
})();
