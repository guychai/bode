// An answer that is put into the socket itself, as packages for tests do, is read a tick later: what listens to that comes before fetch() goes on.
import net from 'node:net';
const real = net.Socket.prototype.connect, write = net.Socket.prototype.write;
const log = [], said = []; // (standard output can be such a socket as well)
const answer = (body, more = '') => `HTTP/1.1 200 OK\r\ncontent-length: ${body.length}\r\n${more}\r\n${body}`;
let give;
net.Socket.prototype.connect = function (...args) {
  this.connecting = true;
  this.setMaxListeners(0);
  process.nextTick(() => { this.connecting = false; this.emit('connect'); this.emit('ready'); });
  return this;
};
net.Socket.prototype.write = function (chunk, encoding, done) { if (typeof encoding === 'function') done = encoding; const text = String(chunk); if (/^(GET|POST) /.test(text)) queueMicrotask(() => give(this)); done?.(); return true; };
const get = async (name, how) => {
  log.length = 0;
  give = (socket) => {
    how(socket);
    (async () => { for (let i = 0; i < 20; i++) await null; log.push('listener through'); })();
    process.nextTick(() => log.push('tick'));
  };
  try { const r = await fetch('http://192.0.2.1:39111/x'); log.push(`fetched ${r.status}`); log.push(await r.text()); } catch (e) { log.push(e.message, e.cause?.message); }
  await new Promise((r) => setTimeout(r, 10));
  said.push(`${name}: ${log.join(', ')}`);
};
await get('whole', (s) => s.push(answer('body')));
await get('again', (s) => s.push(answer('body 2')));
await get('pieces', (s) => { for (const c of ['HTTP/1.1 200 OK\r\ncontent-', 'length: 6\r\n\r\n', 'abc', 'def']) s.push(c); });
await get('until the end', (s) => { s.push('HTTP/1.1 200 OK\r\nconnection: close\r\n\r\nall'); s.push(' of it'); setImmediate(() => s.push(null)); });
await get('no HTTP', (s) => s.push('something else'));
net.Socket.prototype.connect = real; net.Socket.prototype.write = write;
console.log(said.join('\n'));
process.exit();
