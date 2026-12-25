'use strict';
// process.stdout, process.stderr and process.stdin.
const { constants: { S_IFMT, S_IFREG, S_IFIFO, S_IFSOCK, S_IFCHR } } = { constants: require('internal/constants').fs };

/** Writes all bytes synchronously, waiting when a pipe is full. */
function writeAll(fd, bytes) {
  let off = 0;
  while (off < bytes.length) {
    const n = sys.write(fd, bytes, off, bytes.length - off, -1);
    if (n >= 0) off += n;
    else if (n === -11) sys.poll([fd, 4], -1);
    else if (n !== -4) return n;
  }
  return 0;
}
const toBytes = (chunk, encoding) => (typeof chunk === 'string' ? Buffer.from(chunk, encoding) : chunk);

function fdKind(fd) {
  const st = sys.stat(2, fd);
  if (typeof st === 'number') return 'UNKNOWN';
  if (sys.isatty(fd)) return 'TTY';
  switch (st[1] & S_IFMT) {
    case S_IFREG: return 'FILE';
    case S_IFIFO: case S_IFSOCK: return 'PIPE';
    case S_IFCHR: return 'CHAR';
    default: return 'UNKNOWN';
  }
}

function openWritable(fd) {
  const { Writable } = require('stream');
  const kind = fdKind(fd);
  const stream = new Writable({
    decodeStrings: false,
    write(chunk, encoding, cb) {
      const r = writeAll(fd, toBytes(chunk, encoding));
      cb(r < 0 ? require('internal/errors').uvException(r, 'write') : null);
    },
    destroy(err, cb) { cb(err); },
  });
  stream.fd = fd;
  stream._type = kind === 'TTY' ? 'tty' : kind === 'PIPE' ? 'pipe' : 'fs';
  stream._isStdio = true;
  stream.destroySoon = stream.destroy;
  // stdio descriptors are never closed by the stream, which stays usable
  stream._destroy = function(err, cb) { cb(err); this._undestroy(); if (!this._writableState.emitClose) process.nextTick(() => this.emit('close')); };
  if (kind === 'TTY') {
    Object.assign(stream, ttyMethods(fd));
    // the size matters only to those who listen for changes
    const update = () => stream._refreshSize();
    stream.on('newListener', (event) => { if (event === 'resize' && stream.listenerCount('resize') === 0) process.on('SIGWINCH', update); });
    stream.on('removeListener', (event) => { if (event === 'resize' && stream.listenerCount('resize') === 0) process.removeListener('SIGWINCH', update); });
  }
  return stream;
}
function ttyMethods(fd) {
  const { getColorDepth, hasColors, windowSize, refreshSize } = require('internal/tty');
  const [columns, rows] = windowSize(fd), readline = () => require('readline');
  return {
    isTTY: true, columns, rows, getColorDepth, hasColors,
    _refreshSize() { refreshSize(this, fd); },
    cursorTo(x, y, callback) { return readline().cursorTo(this, x, y, callback); },
    moveCursor(dx, dy, callback) { return readline().moveCursor(this, dx, dy, callback); },
    clearLine(direction, callback) { return readline().clearLine(this, direction, callback); },
    clearScreenDown(callback) { return readline().clearScreenDown(this, callback); },
    getWindowSize() { return [this.columns, this.rows]; },
  };
}

function openReadable(fd) {
  const { Readable } = require('stream');
  const loop = require('internal/loop');
  const kind = fdKind(fd);
  let watching = false;
  const stop = () => { if (watching) { watching = false; loop.unwatchFd(fd); } };
  const readSome = () => {
    stop();
    const buf = Buffer.allocUnsafeSlow(65536);
    const n = sys.read(fd, buf, 0, buf.length, -1);
    if (n > 0) stream.push(buf.subarray(0, n));
    else if (n === 0) stream.push(null);
    else if (n === -11) start();
    else stream.destroy(require('internal/errors').uvException(n, 'read'));
  };
  let refed = true, closed = false;
  const start = () => { watching = true; loop.watchFd(fd, 1, readSome, refed); };
  const stream = new Readable({
    highWaterMark: 65536,
    read() { if (watching) return; if (closed) { stream.destroy(require('internal/errors').uvException(-9, 'read')); return; } if (kind === 'FILE') loop.queuePending(readSome); else start(); },
    destroy(err, cb) { stop(); cb(err); },
  });
  stream.fd = fd;
  if (kind === 'TTY') { stream.isTTY = true; stream.isRaw = false; stream.setRawMode = (on) => {
    const err = sys.ttyMode(fd, Boolean(on));
    if (err < 0) stream.emit('error', new (require('internal/errors').ErrnoException)(err, 'setRawMode')); else stream.isRaw = Boolean(on);
    return stream;
  }; }
  stream.ref = () => { refed = true; if (watching) start(); return stream; };
  stream.unref = () => { refed = false; if (watching) start(); return stream; };
  // a paused stream does not keep the process; resume() has to ask for data again
  stream.on('pause', () => { process.nextTick(() => { if (watching && !stream.readableFlowing) { stop(); stream._readableState.reading = false; } }); });
  if (kind === 'PIPE' || kind === 'TTY') {
    stream._handle = {
      fd,
      close(callback) { stop(); closed = true; if (callback) process.nextTick(callback); },
      ref() { stream.ref(); }, unref() { stream.unref(); }, hasRef: () => refed,
      readStart() { if (!closed) start(); return closed ? -9 : 0; }, readStop() { stop(); return 0; },
    };
  }
  return stream;
}

module.exports = {
  open: (fd) => (fd === 0 ? openReadable(fd) : openWritable(fd)),
  writeAll,
  fdKind,
  /** Writes text for warnings: through the stream when it can be overridden, else directly. */
  lazyWrite(fd, text) {
    const s = fd === 2 ? process.stderr : process.stdout;
    s.write(text);
  },
};
