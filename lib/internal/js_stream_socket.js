'use strict';
// A net.Socket on top of any Duplex, so that TLS can run over it. As in Node, writes, the end and closing are done one turn of the loop later: what is written meanwhile goes out together then.
const { Socket } = require('net');
const { setImmediate } = require('timers');
const loop = require('internal/loop');
const { AsyncWrap } = require('internal/async_hooks');
const { Request, EOF } = require('internal/stream_handle');
const { codes: { ERR_STREAM_WRAP } } = require('internal/errors');

const EPIPE = -32, ECANCELED = -125;
class JSStreamHandle {
  constructor(stream) { this.stream = stream; this.wrap = new AsyncWrap('JSSTREAM', this); this.kind = 'js'; this.fd = -1; this.closed = this.reading = false; this.onread = null; this.bytesRead = this.bytesWritten = 0; this.requests = new Set(); }
  get isStream() { return true; }
  notify(fn, ...args) { loop.makeCallbackIn(this.wrap, fn, this, ...args); }
  getAsyncId() { return this.wrap.id; }
  getProviderType() { return this.wrap.type; }
  asyncReset(resource) { this.wrap.reset(resource); }
  get writeQueueSize() { return 0; }
  readStart() { this.reading = true; this.stream.resume(); return 0; }
  readStop() { this.reading = false; this.stream.pause(); return 0; }
  arrived(chunk) { this.bytesRead += chunk.length; this.onread?.(chunk.length, chunk); }
  ended() { this.onread?.(EOF, undefined); }
  request(type, done) {
    const req = new Request(type, this, done);
    this.requests.add(req);
    return (status) => { if (this.requests.delete(req)) req.finish(status); };
  }
  write(bytes, done) {
    if (this.closed) return -9;
    this.bytesWritten += bytes.length;
    const finish = this.request('WRITEWRAP', done);
    // what the stream says of itself is in its error event
    this.stream.write(bytes, (err) => setImmediate(() => finish(err ? EPIPE : 0)));
    return false;
  }
  shutdown(done) {
    if (this.closed) return -107;
    const finish = this.request('SHUTDOWNWRAP', done);
    this.stream.end(() => setImmediate(() => finish(0)));
    return 0;
  }
  close(callback) {
    this.stream.destroy();
    if (this.closed) { if (callback) setImmediate(() => this.notify(callback)); return; }
    this.closed = true;
    setImmediate(() => { for (const req of this.requests) { this.requests.delete(req); req.finish(ECANCELED); } if (callback) this.notify(callback); this.wrap.destroy(); });
  }
  ref() { this.stream.ref?.(); }
  unref() { this.stream.unref?.(); }
  hasRef() { return !this.closed; }
}

class JSStreamSocket extends Socket {
  constructor(stream) {
    const handle = new JSStreamHandle(stream);
    stream.pause();
    super({ handle, manualStart: true });
    this.stream = stream;
    stream.on('error', (err) => this.emit('error', err));
    const ondata = (chunk) => {
      if (typeof chunk === 'string' || stream.readableObjectMode === true) {
        stream.pause();
        stream.removeListener('data', ondata);
        this.emit('error', new ERR_STREAM_WRAP());
        return;
      }
      if (this._handle) handle.arrived(chunk);
    };
    stream.on('data', ondata);
    stream.once('end', () => { if (this._handle) handle.ended(); });
    // its errors were passed on already
    stream.once('close', () => this.destroy());
    this.readable = stream.readable; this.writable = stream.writable;
    this.read(0);
  }
  readStart() { return this._handle.readStart(); }
  readStop() { return this._handle.readStop(); }
  isClosing() { return !this.readable || !this.writable; }
  static get StreamWrap() { return JSStreamSocket; }
}
module.exports = JSStreamSocket;
