// Thousands of answers of one HTTP/2 connection that wait for room: what a client can do with a few bytes takes about the work of the answers, not one that grows with the square of their number.
const http2 = require('http2'), net = require('net');

function frame(type, flags, id, payload = Buffer.alloc(0)) {
  const head = Buffer.alloc(9);
  head.writeUIntBE(payload.length, 0, 3);
  head[3] = type; head[4] = flags;
  head.writeUInt32BE(id, 5);
  return Buffer.concat([head, payload]);
}
const window = (n) => frame(4, 0, 0, Buffer.from([0, 4, 0, 0, n >> 8, n & 255]));
const start = Buffer.from('PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n'), get = Buffer.from([0x82, 0x86, 0x84, 0x01, 1, 0x61]);
const list = (n, make) => Buffer.concat(Array.from({ length: n }, (_, i) => make(2 * i + 1)));
const soon = () => new Promise((done) => setTimeout(done, 10));

const work = (since) => { const { user, system } = process.cpuUsage(since); return user + system; };

/** How much more work `what` makes than the `n` answers that wait. */
async function cost(what, n) {
  let waiting = 0, closed = 0, got = 0;
  const server = http2.createServer({ maxSessionMemory: 1000 });
  server.on('session', (session) => session.on('error', () => {}));
  server.on('stream', (stream) => {
    stream.on('error', () => {}).on('close', () => { closed++; });
    stream.respond({ ':status': 200 });
    stream.end('x'.repeat(200));
    waiting++;
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const client = net.connect(server.address().port, '127.0.0.1').on('error', () => {});
  client.on('data', (chunk) => { got += chunk.length; });
  const first = process.cpuUsage();
  client.write(Buffer.concat([start, window(0)]));
  // more than 5000 at once count as a flood
  for (let from = 0; from < n; from += 4500) {
    client.write(list(4500, (id) => frame(1, 5, 2 * from + id, get)));
    while (waiting < from + 4500) await soon();
    await soon();
  }
  for (let before = -1; got !== before;) { before = got; await soon(); await soon(); }
  const answers = work(first), then = process.cpuUsage(), before = got;
  if (what === 'window') {
    // a byte of room wakes all of them, and is gone before they are asked
    for (let i = 0; i < 300; i++) { client.write(Buffer.concat([window(1), window(0)])); if (i % 10 === 9) await soon(); }
    while (got < before + 600 * 9) await soon(); // as many acknowledgements
  } else {
    client.destroy();
    while (closed < n) await soon();
    await soon(); // the engine lets go of them afterwards
  }
  const took = work(then);
  client.destroy();
  server.close();
  return took / answers;
}
(async () => {
  for (const [what, n, most] of [['window', 4500, 2], ['close', 9000, 1]]) {
    let rate = Infinity;
    for (let i = 0; i < 3 && rate > most; i++) rate = Math.min(rate, await cost(what, n));
    if (process.argv[2]) console.log(rate);
    console.log(`${what}: ${rate <= most ? 'no more than expected' : `${rate.toFixed(1)} times the work of the answers`}`);
  }
})();
