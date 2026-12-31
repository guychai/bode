'use strict';
// process.stdout, process.stderr and process.stdin: a terminal, a socket or a file stream, by what the descriptor is.
const { S_IFMT, S_IFREG, S_IFIFO, S_IFSOCK, S_IFCHR } = require('internal/constants').fs;
const { Buffer } = require('buffer');
const { byteSize } = require('internal/util');

/** Writes all bytes synchronously, waiting when a pipe is full. */
function writeAll(fd, bytes) {
  const size = byteSize(bytes);
  let off = 0;
  while (off < size) {
    const n = sys.write(fd, bytes, off, size - off, -1);
    if (n >= 0) off += n;
    else if (n === -11) sys.poll([fd, 4], -1);
    else if (n !== -4) return n;
  }
  return 0;
}

function fdKind(fd) {
  const st = sys.stat(2, fd);
  if (typeof st === 'number') return 'UNKNOWN';
  if (sys.isatty(fd)) return 'TTY';
  switch (st[1] & S_IFMT) {
    case S_IFREG: case S_IFCHR: return 'FILE';
    case S_IFIFO: case S_IFSOCK: return 'PIPE';
    default: return 'UNKNOWN';
  }
}
/** The handle of the channel to the parent process, when it uses this descriptor. */
const channelOn = (fd) => (!process._isWorker && process.channel && process.channel.fd === fd ? process.channel : undefined);

/** Reports the end of a stream whose descriptor stays open and which stays usable. */
function dummyDestroy(err, cb) {
  cb(err);
  this._undestroy();
  if (!this._writableState.emitClose) process.nextTick(() => this.emit('close'));
}

function makeWritable(fd) {
  const handle = channelOn(fd);
  switch (fdKind(fd)) {
    case 'TTY': return [new (require('tty').WriteStream)(fd), 'tty'];
    case 'FILE': return [new (require('internal/fs/sync_write_stream'))(fd, { autoClose: false }), 'fs'];
    case 'PIPE': return [new (require('net').Socket)({ ...(handle ? { handle } : { fd }), readable: false, writable: true }), 'pipe'];
    default: return [new (require('stream').Writable)({ write(chunk, encoding, cb) { cb(); } })];
  }
}
function openWritable(fd) {
  const [stream, type] = makeWritable(fd);
  if (type !== undefined) stream._type = type;
  stream.fd = fd;
  stream._isStdio = true;
  stream.destroySoon = stream.destroy;
  stream._destroy = dummyDestroy;
  if (stream.isTTY) process.on('SIGWINCH', () => stream._refreshSize());
  return stream;
}

function makeReadable(fd) {
  const handle = channelOn(fd);
  switch (fdKind(fd)) {
    case 'TTY': return new (require('tty').ReadStream)(fd);
    case 'FILE': return new (require('fs').ReadStream)(null, { fd, autoClose: false });
    case 'PIPE': {
      const stream = new (require('net').Socket)({ ...(handle ? { handle } : { fd }), readable: true, writable: false, manualStart: true });
      stream._writableState.ended = true; // it cannot be end()ed
      return stream;
    }
    default: {
      const stream = new (require('stream').Readable)({ read() {} });
      stream.push(null);
      return stream;
    }
  }
}
function openReadable(fd) {
  const stream = makeReadable(fd);
  stream.fd = fd;
  const stop = () => { stream._readableState.reading = false; stream._handle.readStop(); };
  if (stream._handle?.readStop) stop();
  // a process whose input is paused may end
  stream.on('pause', () => process.nextTick(() => { if (stream._handle?.reading && !stream.readableFlowing) stop(); }));
  return stream;
}

/**
 * Stands for process.stdout or process.stderr while only the console writes to it and it is no terminal: then
 * nothing of the real stream can be seen, and need not be loaded. write() tells whether it went well: what is to happen when the
 * reader of a pipe has gone is up to the real stream, which is used from then on.
 */
const quick = [undefined, undefined, undefined];
function quickStream(fd) {
  const known = require('internal/util').standardStreams[fd];
  if (known === undefined || known.isOpen() || Object.getOwnPropertyDescriptor(process, fd === 1 ? 'stdout' : 'stderr')?.get !== known.get) return undefined;
  if (quick[fd] !== undefined) return quick[fd] ?? undefined;
  const kind = fdKind(fd);
  if ((kind !== 'FILE' && kind !== 'PIPE') || channelOn(fd)) { quick[fd] = null; return undefined; }
  return quick[fd] = { isTTY: false, stands: true, listenerCount: () => 1, write: kind === 'FILE' ? toFile : toPipe };
  function toFile(text) {
    const n = sys.writeText(fd, text, 0);
    return n >= 0 || writeAll(fd, restOf(text, n)) === 0 || failed();
  }
  function toPipe(text) {
    let n = sys.writeText(fd, text, 0, true);
    if (n >= 0) return true;
    let rest = restOf(text, n);
    if (n <= WROTE_SOME) oneMoreTurn();
    // A reader that is at work is waited for: that is quicker, and nothing piles up. One that does nothing must not stop the program.
    while (n === EAGAIN || n === EINTR || n <= WROTE_SOME) {
      if (sys.poll([fd, 4], PATIENCE)[0] === 0) { quick[fd] = null; (fd === 1 ? process.stdout : process.stderr).write(rest); return true; }
      n = sys.write(fd, rest, 0, rest.length, -2);
      if (n === rest.length) return true;
      if (n >= 0) { rest = rest.subarray(n); n = EAGAIN; }
    }
    return failed();
  }
  function failed() { quick[fd] = null; return false; }
}
/** The loop turns once more after a write that did not go out at once, as it would for the real stream. */
function oneMoreTurn() {
  if (turning) return;
  turning = true;
  require('internal/loop').feed(() => { turning = false; });
}
let turning = false;
const EAGAIN = -11, EINTR = -4;
const WROTE_SOME = -10000; // as in src/node_fast.blood
const PATIENCE = 2; // milliseconds
const restOf = (text, n) => Buffer.from(text, 'utf8').subarray(n <= WROTE_SOME ? WROTE_SOME - n : 0);

module.exports = {
  open: (fd) => (fd === 0 ? openReadable(fd) : openWritable(fd)),
  writeAll, fdKind, quickStream,
  /** Writes text for warnings: through the stream when it can be overridden, else directly. */
  lazyWrite(fd, text) { (quickStream(fd) ?? (fd === 2 ? process.stderr : process.stdout)).write(text); },
};
