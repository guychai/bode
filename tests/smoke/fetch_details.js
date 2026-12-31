// Edges of WebIDL in fetch, WebSocket, EventSource and their events, and what a WebSocket makes of its frames.
const http = require('node:http');
const { createHash } = require('node:crypto');
const { finished } = require('node:stream');
const { inspect } = require('node:util');
if (globalThis.EventSource === undefined) { // it needs a flag
  const { spawnSync } = require('node:child_process');
  process.exit(spawnSync(process.execPath, ['--experimental-eventsource', '--no-warnings', __filename], { stdio: 'inherit' }).status);
}

const show = (v) => (v instanceof Error ? `${v.name} ${v.code} ${v.message}` : inspect(v, { breakLength: Infinity }));
const say = async (label, f) => { try { console.log(label, show(await f())); } catch (e) { console.log(label, 'throws', show(e)); } };

async function values() {
  for (const C of [WebSocket, EventSource, CloseEvent, MessageEvent, ErrorEvent]) {
    console.log(C.name, Object.getOwnPropertyNames(C.prototype).join());
    for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(C.prototype))) if (d.get) await say(`${C.name} ${k}`, () => d.get.call({}));
  }
  await say('close', () => WebSocket.prototype.close.call({}));
  await say('textStream', () => Blob.prototype.textStream.call({}));
  await say('code -1', () => new CloseEvent('a', { code: -1 }).code);
  await say('code 70000.9', () => new CloseEvent('a', { code: 70000.9 }).code);
  await say('symbol', () => new CloseEvent(Symbol('a')));
  await say('late', () => new ErrorEvent('a', 5));
  await say('origin', () => new MessageEvent('a', { origin: '\ud800' }).origin);
  await say('ports', () => Object.isFrozen(new MessageEvent('a').ports));
  await say('bad ports', () => new MessageEvent('a', { ports: 'xy' }));
  await say('id', () => new MessageEvent('a', { lastEventId: Symbol('a') }));
  await say('clone', () => structuredClone(new MessageEvent('a')));
  await say('node', () => new EventSource('http://localhost', { node: 5 }));

  // handlers move behind other listeners when they are set again, and are the same as a listener
  {
    const w = new WebSocket('ws://127.0.0.1:1'), order = [], f = () => order.push('f');
    w.onerror = f;
    w.addEventListener('error', f);
    w.addEventListener('error', () => order.push('g'));
    w.dispatchEvent(new Event('error'));
    w.onerror = f;
    w.dispatchEvent(new Event('error'));
    w.onerror = 5;
    console.log(order.join(), w.onerror);
    w.close();
  }

  const post = (body, more) => new Request('http://localhost', { method: 'POST', duplex: 'half', body, ...more });
  await say('shared', () => new Response(new SharedArrayBuffer(2)).text());
  await say('shared view', () => new Response(new Uint8Array(new SharedArrayBuffer(2))).text());
  const gone = new ArrayBuffer(4), view = new Uint8Array(gone, 1);
  structuredClone(gone, { transfer: [gone] });
  for (const b of [gone, view]) await say('detached', () => new Response(b).bytes());
  await say('keepalive', () => post((async function* () { yield 'a'; })(), { keepalive: true }));
  await say('no byob', () => new Response((async function* () { yield 'a'; })()).body.getReader({ mode: 'byob' }));
  await say('iterable', () => new Response((async function* () { yield 'a'; yield [66]; yield ''; })()).text());
  await say('no iterator', () => new Response({ [Symbol.asyncIterator]: () => 5 }));
  await say('status', () => new Response('', { status: 65736 }).status);
  await say('negative', () => new Response('', { status: -65336 }).status);
  await say('headers first', () => new Response('', { status: 5, headers: 5 }));
  await say('hidden', () => [...new Headers(Object.defineProperty({}, 'x', { value: 'y' }))]);
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 128 }, false, ['decrypt']);
  await say('decrypt', () => crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(12) }, key, new Uint8Array(20)).catch((e) => e.cause));
  await new Promise((done) => {
    const s = new ReadableStream({ start(c) { c.close(); } });
    finished(s, (...a) => { console.log('finished', a); done(); });
    s.getReader().read();
  });
}

// frames
const frame = (op, ...data) => Buffer.from([128 | op, Buffer.concat(data.map((d) => Buffer.from(d))).length, ...Buffer.concat(data.map((d) => Buffer.from(d)))]);
const server = http.createServer();
server.on('upgrade', (req, socket) => {
  const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.on('error', () => {});
  socket.write(`HTTP/1.1 101 X\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  let got = Buffer.alloc(0);
  socket.on('data', (d) => {
    for (got = Buffer.concat([got, d]); got.length >= 6 && got.length >= 6 + (got[1] & 127);) {
      const n = got[1] & 127, data = got.subarray(6, 6 + n).map((b, i) => b ^ got[2 + (i & 3)]);
      console.log('server', got[0] & 15, data.toString('latin1'));
      if ((got[0] & 15) === 8) socket.end(frame(8, [3, 232], '\ufeffbye'));
      got = got.subarray(6 + n);
    }
  });
  socket.write(frame(1, '\ufeffhi'));
});
values().then(() => server.listen(0, '127.0.0.1', () => {
  const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}`);
  ws.onmessage = ({ data }) => {
    console.log([...data].length, data);
    ws.send(new Uint8Array(new SharedArrayBuffer(2)));
    ws.close(3000.7, 'é');
    ws.send('late');
    console.log(ws.readyState);
  };
  ws.onclose = ({ code, reason }) => { console.log(code, [...reason].length, reason, ws.bufferedAmount); server.close(); process.exit(); };
}));
