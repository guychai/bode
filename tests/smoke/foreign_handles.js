// Sockets on handles that a program has made itself, in the language of Node's own: requests are objects, and the number of bytes read is in a list that all share.
process.noDeprecation = true;
const net = require('net');
const { ShutdownWrap, WriteWrap, streamBaseState: state, kReadBytesOrError, kArrayBufferOffset, kBytesWritten, kLastWriteErr, ...rest } = process.binding('stream_wrap');
const { UV_EOF } = process.binding('uv');
console.log(typeof ShutdownWrap, typeof WriteWrap, state.constructor.name, state.length, kReadBytesOrError, kArrayBufferOffset, kBytesWritten, kLastWriteErr, rest);
const show = (v) => (v instanceof Uint8Array ? `<${Buffer.from(v).toString()}>` : Array.isArray(v) ? `[${v.map(show)}]` : v instanceof WriteWrap ? 'WriteWrap' : v instanceof ShutdownWrap ? 'ShutdownWrap' : JSON.stringify(v));

class Handle {
  constructor(name, { later = false, early = false, fails = 0 } = {}) { Object.assign(this, { name, later, early, fails }); }
  say(...what) { console.log(this.name, ...what); }
  readStart() { this.say('readStart', this.reading); return 0; }
  readStop() { this.say('readStop', this.reading); return 0; }
  ref() {}
  unref() {}
  getAsyncId() { return 77; }
  give(data, n = data.byteLength, offset = 0) { state[kReadBytesOrError] = n; state[kArrayBufferOffset] = offset; this.onread(data); }
  #written(kind, req, ...args) {
    this.say(kind, req, args.map(show).join());
    state[kLastWriteErr] = 0;
    state[kBytesWritten] = 7;
    if (!this.later) return this.fails;
    const later = new WriteWrap();
    later.writeStatus = this.early ? this.fails : null;
    if (!this.early) setImmediate(() => { this.say(show(later), later.handle === this, later.async, later.bytes, show(later.buffer), later.writeStatus); later.oncomplete(this.fails); });
    return later;
  }
  writeBuffer(req, data) { return this.#written('writeBuffer', req, data); }
  writev(req, chunks, allBuffers) { return this.#written('writev', req, chunks, allBuffers); }
  writeUtf8String(req, text) { return this.#written('writeUtf8String', req, text); }
  writeLatin1String(req, text) { return this.#written('writeLatin1String', req, text); }
  writeAsciiString(req, text) { return this.#written('writeAsciiString', req, text); }
  writeUcs2String(req, text) { return this.#written('writeUcs2String', req, text); }
  shutdown(req) { this.say('shutdown', show(req), req.handle === this); setImmediate(() => req.oncomplete(0)); return 0; }
  close(done) { this.say('close', typeof done); setImmediate(done); }
}
const closed = (socket) => new Promise((resolve) => socket.on('close', (bad) => { console.log('closed', bad); resolve(); }));
const written = (socket, ...args) => new Promise((resolve) => socket.write(...args, (e) => { console.log('written', e ? `${e.code} ${e.syscall}` : 'well'); resolve(); }));

(async () => {
  for (const [name, options] of [['at once', {}], ['later', { later: true }], ['told late', { later: true, early: true }]]) {
    const handle = new Handle(name, options), socket = new net.Socket({ handle, readable: true, writable: true });
    console.log(socket._handle === handle, socket[Object.getOwnPropertySymbols(socket).find((s) => s.description === 'async_id_symbol')]);
    socket.on('data', (data) => console.log('data', data.constructor.name, data.toString()));
    socket.on('end', () => console.log('end'));
    await new Promise(setImmediate);
    handle.give(Buffer.from('a buffer'));
    handle.give(new TextEncoder().encode('an array buffer').buffer);
    handle.give(new TextEncoder().encode('..a part..').buffer, 6, 2);
    for (const args of [['text'], ['latin', 'latin1'], ['ascii', 'ascii'], ['wide', 'utf16le'], ['aGV4', 'base64'], [Buffer.from('bytes')]]) await written(socket, ...args);
    socket.cork(); socket.write('one'); socket.write('two', 'latin1'); socket.uncork();
    await new Promise((resolve) => setTimeout(resolve, 20));
    socket.cork(); socket.write(Buffer.from('three')); socket.write(Buffer.from('four')); socket.uncork();
    await new Promise((resolve) => setTimeout(resolve, 20));
    handle.give(undefined, UV_EOF);
    await closed(socket);
  }
  // full: it is told to stop, and to go on
  const slow = new Handle('slow'), socket = new net.Socket({ handle: slow, readable: true, writable: true, highWaterMark: 4 });
  await new Promise(setImmediate);
  slow.give(Buffer.from('12345678'));
  console.log(slow.reading, socket.readableLength, String(socket.read()));
  await new Promise(setImmediate);
  console.log(slow.reading);
  socket.destroy();
  await closed(socket);
  // errors
  for (const [what, options, act] of [
    ['reading', {}, (h) => h.give(undefined, -104)],
    ['writing', { fails: -32 }, (h, s) => s.write('x')],
    ['writing later', { fails: -32, later: true }, (h, s) => s.write('x')],
    ['writing, told late', { fails: -32, later: true, early: true }, (h, s) => s.write('x')],
  ]) {
    const handle = new Handle(what, options), s = new net.Socket({ handle, readable: true, writable: true });
    s.on('error', (e) => console.log(what, e.code, e.syscall, e.message));
    act(handle, s);
    await closed(s);
  }
})();
