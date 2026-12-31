'use strict';
// HTTP/2 over a stream of the program's own: in which turn of the loop frames go out. As in Node, a write is over one turn after the stream says so, and what is
// written meanwhile goes together: an answer beside an acknowledgement comes a turn later, and whether its trailer still gets out before the other side closes follows from that.
const assert = require('assert');
const http2 = require('http2');
const { Duplex } = require('stream');

const NAMES = ['DATA', 'HEADERS', 'PRIORITY', 'RST_STREAM', 'SETTINGS', 'PUSH_PROMISE', 'PING', 'GOAWAY'];
const frame = (type, flags, id, body) => { const f = Buffer.alloc(9); f.writeUIntBE(body.length, 0, 3); f[3] = type; f[4] = flags; f.writeUInt32BE(id, 5); return Buffer.concat([f, body]); };
const request = (id) => frame(1, 5, id, Buffer.from([0x82, 0x86, 0x84, 0x01, 1, 104])), ping = frame(6, 0, 0, Buffer.alloc(8, 1));
const start = Buffer.concat([Buffer.from('PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n'), frame(4, 0, 0, Buffer.alloc(0))]);

const WANT = {
  'request 0': '0 SETTINGS 0, 1 SETTINGS 0, 3 HEADERS 1, 3 DATA 1, close 1 0',
  'request 1': '0 SETTINGS 0, 1 SETTINGS 0, 3 HEADERS 1, 3 DATA 1, 5 HEADERS 1, close 1 0',
  'request 3': '0 SETTINGS 0, 1 SETTINGS 0, 3 HEADERS 1, 3 DATA 1, 5 HEADERS 1, close 1 0',
  'at once 0': '0 SETTINGS 0, 1 SETTINGS 0, 1 HEADERS 1, 1 DATA 1, close 1 0',
  'at once 1': '0 SETTINGS 0, 1 SETTINGS 0, 1 HEADERS 1, 1 DATA 1, 3 HEADERS 1, close 1 0',
  'at once 3': '0 SETTINGS 0, 1 SETTINGS 0, 1 HEADERS 1, 1 DATA 1, 3 HEADERS 1, close 1 0',
  'ping, request 0': '0 SETTINGS 0, 1 SETTINGS 0, 3 PING 0, 4 HEADERS 1, 4 DATA 1, close 1 8',
  'ping, request 1': '0 SETTINGS 0, 1 SETTINGS 0, 3 PING 0, 4 HEADERS 1, 4 DATA 1, close 1 0',
  'ping, request 3': '0 SETTINGS 0, 1 SETTINGS 0, 3 PING 0, 4 HEADERS 1, 4 DATA 1, 6 HEADERS 1, close 1 0',
  'request, ping 0': '0 SETTINGS 0, 1 SETTINGS 0, 3 PING 0, 4 HEADERS 1, 4 DATA 1, close 1 8',
  'request, ping 1': '0 SETTINGS 0, 1 SETTINGS 0, 3 PING 0, 4 HEADERS 1, 4 DATA 1, close 1 0',
  'request, ping 3': '0 SETTINGS 0, 1 SETTINGS 0, 3 PING 0, 4 HEADERS 1, 4 DATA 1, 6 HEADERS 1, close 1 0',
  'two 0': '0 SETTINGS 0, 1 SETTINGS 0, 3 HEADERS 1, 3 HEADERS 3, 3 DATA 1, 3 DATA 3, close 1 0, close 3 0',
  'two 1': '0 SETTINGS 0, 1 SETTINGS 0, 3 HEADERS 1, 3 HEADERS 3, 3 DATA 1, 3 DATA 3, 5 HEADERS 1, 5 HEADERS 3, close 1 0, close 3 0',
  'two 3': '0 SETTINGS 0, 1 SETTINGS 0, 3 HEADERS 1, 3 HEADERS 3, 3 DATA 1, 3 DATA 3, 5 HEADERS 1, 5 HEADERS 3, close 1 0, close 3 0'
};

/** Gives `parts` to a server two turns apart, and ends the line `wait` turns after the last. What the server writes, with the turns, and how its streams close. */
async function play(parts, wait) {
  const said = [];
  let now = 0;
  const turn = () => new Promise((done) => { setImmediate(() => { now++; done(); }); });
  const side = new Duplex({
    read() {},
    write(b, encoding, done) { if (b.length >= 9 && b.readUIntBE(0, 3) + 9 >= b.length && b[3] < 8 && b.latin1Slice(0, 3) !== 'aaa') said.push(`${now} ${NAMES[b[3]]} ${b.readUInt32BE(5)}`); done(); },
  });
  side.on('error', () => {});
  const session = http2.performServerHandshake(side);
  session.on('error', () => {});
  session.on('stream', (s) => {
    s.on('error', () => {}).on('close', () => said.push(`close ${s.id} ${s.rstCode}`));
    s.respond({}, { waitForTrailers: true });
    s.on('wantTrailers', () => s.sendTrailers({ t: '1' }));
    s.end('a'.repeat(200));
  });
  await turn();
  for (const part of parts) { side.push(part); await turn(); await turn(); }
  for (let i = 0; i < wait; i++) await turn();
  side.push(null);
  for (let i = 0; i < 4; i++) await turn();
  session.destroy();
  await turn(); await turn();
  return said.join(', ');
}
const both = (a, b) => Buffer.concat([a, b]);
(async () => {
  const got = {};
  for (const [name, parts] of Object.entries({ 'request': [start, request(1)], 'at once': [both(start, request(1))], 'ping, request': [start, both(ping, request(1))], 'request, ping': [start, both(request(1), ping)], 'two': [start, both(request(1), request(3))] })) for (const wait of [0, 1, 3]) got[`${name} ${wait}`] = await play(parts, wait);
  if (process.argv[2] === 'print') { console.log(got); return; }
  assert.deepStrictEqual(got, WANT);
})();
