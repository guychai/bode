'use strict';
// The heads of answers, byte for byte: what writeHead() is given goes out in one piece if there is nothing unusual in it, and by the long way otherwise.
const http = require('http');
const net = require('net');

const cases = {
  plain: (res) => res.writeHead(200, { 'Content-Type': 'text/plain', 'content-length': 2, 'X-Empty': '', 'X-Zero': 0, 'X-Big': 9007199254740991, 'X-Half': 1.5, 'X-Minus': -3, 'X-Yes': true, 'X-Null': null }),
  allText: (res) => res.writeHead(200, { 'Content-Type': 'text/plain', 'X-Latin': 'gr\u00fc\u00dfe\t\u00ff', 'x!#$%&\'*+-.^_`|~9': 'odd name' }),
  keys: (res) => {
    const headers = { b: '1', 7: 'seven', a: '2', [Symbol('no')]: 'x' };
    Object.defineProperty(headers, 'hidden', { value: 'x' });
    res.writeHead(200, headers);
  },
  getter: (res) => res.writeHead(200, { get 'X-Made'() { return 'made'; }, 'X-After': 'a' }),
  inherited: (res) => res.writeHead(200, Object.create({ 'X-Not': 'mine' }, { 'X-Own': { value: 'own', enumerable: true } })),
  lists: (res) => res.writeHead(200, { 'Set-Cookie': ['a=1', 'b=2'], 'X-List': [1, 'two'], 'Cookie': ['c=1', 'd=2'], 'X-None': [] }),
  close: (res) => res.writeHead(200, { 'Connection': 'close', 'Content-Length': '2' }),
  twice: (res) => res.writeHead(200, { 'Connection': 'close', 'connection': 'keep-alive', 'Content-Length': 2 }),
  chunked: (res) => res.writeHead(200, { 'TRANSFER-ENCODING': 'chunked', 'Date': 'never', 'Keep-Alive': 'timeout=1' }),
  trailer: (res) => { res.writeHead(200, { 'Trailer': 'X-Sum' }); res.addTrailers({ 'X-Sum': '7' }); },
  trailerWithLength: (res) => res.writeHead(200, { 'Trailer': 'X-Sum', 'Content-Length': 2 }),
  disposition: (res) => res.writeHead(200, { 'Content-Length': 2, 'Content-Disposition': 'inline; filename="gr\u00fcn"' }),
  setBefore: (res) => { res.setHeader('X-One', 1); res.setHeader('x-two', 'zwei'); res.setHeader('Connection', 'close'); res.writeHead(201, 'Made', { 'X-Two': '2', 'X-Three': '3' }); },
  onlySet: (res) => { res.setHeader('Content-Length', 2); res.setHeader('X-Two', ['a', 'b']); res.writeHead(200); },
  flat: (res) => res.writeHead(200, ['X-A', '1', 'x-a', '2', 'Content-Length', '2']),
  wrongName: (res) => res.writeHead(200, { 'X-Good': 'a', 'X Bad': 'b' }),
  emptyName: (res) => res.writeHead(200, { '': 'b' }),
  wideName: (res) => res.writeHead(200, { 'X-\u0100': 'b' }),
  newline: (res) => res.writeHead(200, { 'X-Good': 'a', 'X-Bad': 'b\r\nX-Injected: yes' }),
  zero: (res) => res.writeHead(200, { 'X-Bad': 'a\0' }),
  wide: (res) => res.writeHead(200, { 'X-Bad': '\u20ac' }),
  nothing: (res) => res.writeHead(200, { 'X-Bad': undefined }),
  nothingSet: (res) => { res.setHeader('X-A', 1); res.writeHead(200, { 'X-Bad': undefined }); },
  symbol: (res) => res.writeHead(200, { 'X-Bad': Symbol('s') }),
  none: (res) => res.writeHead(204, { 'X-A': 'b' }),
};

const server = http.createServer((req, res) => {
  if (!req.url.endsWith('chunked')) res.sendDate = false;
  let said = '';
  try { cases[req.url.slice(1)](res); } catch (e) { said = `${e.name} ${e.code}: ${e.message}`; }
  if (said !== '') { console.log(req.url, said, res.headersSent); req.socket.end(); return; }
  res.end('ok');
});
/** Everything that comes back for one request. */
const ask = (path) => new Promise((resolve) => {
  let all = '';
  const socket = net.connect(server.address().port, '127.0.0.1').setEncoding('latin1');
  socket.on('data', (d) => { all += d; }).on('close', () => resolve(all)).end(`GET ${path} HTTP/1.1\r\nHost: a\r\n\r\n`);
});

/** Bodies of texts and bytes of all sizes that go out together, to somebody who reads late: nothing may be lost, doubled or out of order. */
const sizes = [1, 4095, 4096, 70000, 10, 300000, 3, 65536, 5000, 0, 2000000, 7];
const bodies = http.createServer((req, res) => {
  res.cork();
  for (const [i, size] of sizes.entries()) res.write(i % 3 === 0 ? 'a\u00fc'.repeat(size).slice(0, size) : Buffer.alloc(size, `${i}bytes`));
  res.uncork();
  res.end(Buffer.alloc(9000, 'end'));
});
async function big() {
  const { createHash } = require('crypto');
  const wanted = Buffer.concat([...sizes.map((size, i) => (i % 3 === 0 ? Buffer.from('a\u00fc'.repeat(size).slice(0, size)) : Buffer.alloc(size, `${i}bytes`))), Buffer.alloc(9000, 'end')]);
  const { promise, resolve } = Promise.withResolvers();
  http.get({ port: bodies.address().port, host: '127.0.0.1' }, (res) => {
    const parts = [];
    setTimeout(() => res.on('data', (d) => { parts.push(d); res.pause(); setImmediate(() => res.resume()); }).on('end', () => resolve(Buffer.concat(parts))), 100);
  });
  const got = await promise;
  console.log('bodies', got.length, got.equals(wanted), createHash('sha256').update(got).digest('hex').slice(0, 16));
}

server.listen(0, '127.0.0.1', async () => {
  for (const name of Object.keys(cases)) console.log(name, JSON.stringify(await ask(`/${name}`)));
  server.close();
  bodies.listen(0, '127.0.0.1', async () => { await big(); bodies.close(); });
});

// Messages keep the places of the events that all have, as Node's do: programs see them.
for (const message of [new http.OutgoingMessage(), new http.ServerResponse({ method: 'GET' }), new http.IncomingMessage(null)]) {
  message.once('close', () => {}).emit('close');
  console.log(message.constructor.name, Object.keys(message._events).join(), message.eventNames().length);
}
