// What a debugger sends arrives whole, in whatever pieces it comes: one byte at a time, 6 MB in one message, two messages at once.
const { spawn } = require('node:child_process'), net = require('node:net');
const frame = (text) => {
  const data = Buffer.from(text), wide = data.length > 65535 ? 8 : data.length > 125 ? 2 : 0, head = Buffer.alloc(6 + wide);
  head[0] = 0x81; head[1] = 0x80 | (wide === 8 ? 127 : wide === 2 ? 126 : data.length);
  if (wide === 8) head.writeBigUInt64BE(BigInt(data.length), 2); else if (wide === 2) head.writeUInt16BE(data.length, 2);
  head.writeUInt32BE(0x01020304, 2 + wide);
  for (let i = 0; i < data.length; i++) data[i] ^= head[2 + wide + (i & 3)];
  return Buffer.concat([head, data]);
};
const ask = (id, n) => JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: `"${'é'.repeat(n)}".length` } });
const child = spawn(process.execPath, ['--inspect=0', '-e', 'setInterval(() => {}, 1000)'], { stdio: ['ignore', 'ignore', 'pipe'] });
let text = '';
child.stderr.on('data', async function listen(d) {
  text += d;
  const m = /ws:\/\/127\.0\.0\.1:(\d+)\/(\S+)\n/.exec(text);
  if (!m) return;
  child.stderr.off('data', listen).resume();
  const talk = (name, last, pieces) => new Promise((done) => {
    let got = '', open = false;
    const c = net.connect(+m[1], '127.0.0.1', () => c.write(`GET /${m[2]} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`));
    c.setNoDelay(true).on('close', done).on('data', async (d) => {
      got += d.toString('latin1');
      if (!open) { open = true; for (const p of pieces) { c.write(p); await new Promise(setImmediate); } }
      if (!got.includes(`"id":${last}`) || !got.endsWith('}')) return;
      console.log(name, got.match(/\{"id".*?\}\}\}/g).join(' '));
      c.destroy();
    });
  });
  await talk('bytes', 1, [...frame(ask(1, 200))].map((b) => Buffer.from([b])));
  await talk('large', 2, [frame(ask(2, 3e6))]);
  await talk('two', 4, [Buffer.concat([frame(ask(3, 5)), frame(ask(4, 70000))])]);
  child.kill();
});
