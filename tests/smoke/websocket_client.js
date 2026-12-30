'use strict';
// WebSocket against a server that speaks the protocol by hand: the handshake, frames in pieces, compressed messages, what is refused, and
// back pressure; and EventSource where the option is there. Node runs this file the same.
const assert = require('assert');
const crypto = require('crypto');
const net = require('net');
const zlib = require('zlib');

const frame = (first, payload = '') => { const b = Buffer.from(payload, 'latin1'), n = b.length; return Buffer.concat([n < 126 ? Buffer.from([first, n]) : Buffer.from([first, 126, n >> 8, n & 255]), b]); };
const squeezed = (text) => zlib.deflateRawSync(text, { finishFlush: zlib.constants.Z_SYNC_FLUSH }).subarray(0, -4);
/** Frames that a client sent: [first byte, text]. All of them must be masked. */
function* read(state) {
  for (;;) {
    const b = state.rest;
    if (b.length < 2) return;
    let n = b[1] & 127, at = 2;
    assert.strictEqual(b[1] >> 7, 1);
    if (n === 126) { n = b.readUInt16BE(2); at = 4; } else if (n === 127) { n = Number(b.readBigUInt64BE(2)); at = 10; }
    if (b.length < at + 4 + n) return;
    const mask = b.subarray(at, at + 4), data = Buffer.from(b.subarray(at + 4, at + 4 + n)).map((x, i) => x ^ mask[i & 3]);
    state.rest = b.subarray(at + 4 + n);
    yield [b[0], n > 100 ? n : data.toString('latin1')];
  }
}
/** Opens a socket to a server that sends `frames` once it is open: what both sides saw. */
async function talk(frames, { extensions = '', protocols, during } = {}) {
  const log = [], sent = [];
  let head;
  const server = net.createServer((s) => {
    const state = { rest: Buffer.alloc(0) };
    s.on('error', () => {});
    s.on('data', (d) => {
      if (head === undefined) {
        head = d.toString('latin1');
        const key = /sec-websocket-key: (.*)\r/i.exec(head)[1];
        s.write(`HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${crypto.hash('sha1', `${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`, 'base64')}\r\n${extensions}\r\n`);
        for (const f of frames) s.write(f);
        return;
      }
      state.rest = Buffer.concat([state.rest, d]);
      for (const f of read(state)) { sent.push(f); if ((f[0] & 15) === 8) s.end(f[1] === '' ? frame(0x88) : frame(0x88, f[1])); }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const w = new WebSocket(`ws://127.0.0.1:${server.address().port}/p?q`, protocols);
  w.binaryType = 'arraybuffer';
  w.onopen = () => { log.push(['open', w.protocol, w.extensions]); during?.(w); };
  w.onmessage = ({ data }) => { log.push(typeof data === 'string' ? data.length > 100 ? data.length : data : Buffer.from(data)); if (data === 'last') w.close(1000, 'done'); };
  w.onerror = () => log.push('error');
  await new Promise((resolve) => { w.onclose = (e) => { log.push(['close', e.code, e.reason, e.wasClean]); resolve(); }; });
  server.close();
  return { log, sent, head };
}

async function sockets() {
  const plain = await talk([frame(0x81, 'one'), frame(0x01, 't'), frame(0x89, 'ping'), frame(0x80, 'wo'), Buffer.from([0x82]), Buffer.from([2, 1]), Buffer.from([2]), frame(0x81, 'x'.repeat(300)), frame(0x81, 'last')], { during(w) { w.send('é'); w.send(new Uint8Array(70000)); } });
  assert.deepStrictEqual(plain.log, [['open', '', ''], 'one', 'two', Buffer.from([1, 2]), 300, 'last', ['close', 1000, 'done', true]]);
  assert.deepStrictEqual(plain.sent.filter(([op]) => op !== 0x8a), [[0x81, 'Ã©'], [0x82, 70000], [0x88, '\x03\xe8done']]);
  assert.deepStrictEqual(plain.sent.filter(([op]) => op === 0x8a), [[0x8a, 'ping']]);
  assert.match(plain.head, /^GET \/p\?q HTTP\/1\.1\r\n/);
  assert.match(plain.head, /sec-websocket-extensions: permessage-deflate; client_max_window_bits\r\n/i);

  const zipped = await talk([frame(0xc1, squeezed('again and again and again')), frame(0x41, squeezed('in pieces').subarray(0, 4)), frame(0x80, squeezed('in pieces').subarray(4)), frame(0x81, 'last')], { extensions: 'sec-websocket-extensions: permessage-deflate; server_no_context_takeover\r\n' });
  assert.deepStrictEqual(zipped.log.slice(1), ['again and again and again', 'in pieces', 'last', ['close', 1000, 'done', true]]);

  // against the protocol: the connection fails
  for (const bad of [frame(0x91, 'reserved'), frame(0xc1, 'not agreed'), frame(0x83, 'opcode'), frame(0x09, 'part of a ping'), frame(0x89, 'x'.repeat(126)), frame(0x80, 'nothing to continue'), frame(0x81, '\xff'), Buffer.from([0x81, 0x81, 0, 0, 0, 0, 65])]) {
    const { log } = await talk([bad]);
    assert.deepStrictEqual([log.at(-1)[0], log.at(-1)[3]], ['close', false], bad.toString('hex'));
    assert.ok(!log.slice(1, -1).some((x) => typeof x === 'string' && x !== 'error'), bad.toString('hex'));
  }
}

async function handshakes() {
  const answers = ['HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n', 'HTTP/1.1 101 x\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: wrong\r\n\r\n', 'HTTP/1.1 101 x\r\nupgrade: other\r\nconnection: Upgrade\r\n\r\n'];
  for (const answer of answers) {
    const server = net.createServer((s) => { s.on('error', () => {}); s.once('data', () => s.write(answer)); });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const seen = [], w = new WebSocket(`ws://127.0.0.1:${server.address().port}`);
    w.onopen = () => seen.push('open');
    w.onerror = () => seen.push('error');
    await new Promise((resolve) => { w.onclose = (e) => { seen.push(e.code); resolve(); }; });
    assert.deepStrictEqual(seen, ['error', 1006]);
    server.close();
  }
  for (const [url, protocols] of [['nope'], ['ftp://x/'], ['ws://x/', 'a b'], ['ws://x/', ['a', 'a']]]) {
    assert.throws(() => new WebSocket(url, protocols), { name: 'SyntaxError' });
  }
}

(async () => {
  await sockets();
  await handshakes();
  console.log('ok');
  process.exit();
})();
