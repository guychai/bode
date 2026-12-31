// What a server sends behind a complete answer is never the start of the next one: neither a whole second answer nor a piece of one, also when nobody read the first yet.
const net = require('node:net'), { createHash } = require('node:crypto');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const big = 'a'.repeat(300000);
const behind = {
  nothing: '', lines: '\r\n\r\n', letter: 'H', half: 'HTTP/1.1 200 EVIL\r\nx-tag: evil\r\nx: ', status: 'HTTP/1.1 200 EV', fields: `HTTP/1.1 200 EVIL\r\n${'x: y\r\n'.repeat(40)}x`,
  whole: 'HTTP/1.1 200 EVIL\r\nx-tag: evil\r\ncontent-length: 4\r\n\r\nEVIL', junk: 'junk',
};
let connections = 0, last;
const server = net.createServer((c) => {
  const id = ++connections;
  c.on('error', () => {}).on('data', (d) => {
    const [, size, what] = /^\w+ \/(\w+)\/(\w*)/.exec(d.toString('latin1')) ?? [];
    if (size === undefined) { c.end(); return; } // the end of a WebSocket
    if (size === 'socket') {
      const key = /sec-websocket-key: (\S+)/i.exec(d.toString('latin1'))[1], accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
      c.write(`HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: upgrade\r\nsec-websocket-accept: ${accept}\r\n\r\n\x81\x05${String(id === last).padEnd(5)}`, 'latin1');
      return;
    }
    last = id;
    if (size === 'next') { c.write(`HTTP/1.1 200 OK\r\nx-tag: next\r\nx-id: ${id}\r\ncontent-length: 4\r\n\r\nnext`); return; }
    const body = size === 'big' ? big : 'small';
    c.write(`HTTP/1.1 200 OK\r\nx-tag: ${what}\r\nx-id: ${id}\r\ntransfer-encoding: chunked\r\n\r\n${body.length.toString(16)}\r\n${body}\r\n0\r\nx-end: 1\r\n\r\n${behind[what]}`);
  });
}).listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  // a WebSocket takes a kept connection as well
  for (const what of ['nothing', 'half', 'status', 'whole']) {
    await (await fetch(`${base}/small/${what}`)).text();
    await sleep(5);
    const socket = new WebSocket(`${base.replace('http', 'ws')}/socket/`);
    console.log('WebSocket', what, await new Promise((done) => { socket.onmessage = (e) => done(`on the connection of the last answer: ${e.data}`); socket.onerror = (e) => done(`fails: ${e.message}`); }));
    socket.close();
  }
  for (const size of ['small', 'big']) for (const what of Object.keys(behind)) {
    const res = await fetch(`${base}/${size}/${what}`);
    if (size === 'big') await sleep(10); // it waits, and what comes behind it as well
    const text = await res.text();
    await sleep(5);
    const next = await fetch(`${base}/next/`);
    console.log(size, what, res.status, res.statusText, res.headers.get('x-tag'), text === (size === 'big' ? big : 'small'), '|', next.status, next.statusText, [...next.headers.keys()].join(), next.headers.get('x-tag'), await next.text(), next.headers.get('x-id') === res.headers.get('x-id') ? 'on the same connection' : 'on a new one');
  }
  process.exit();
});
