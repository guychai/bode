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
  // stdio descriptors are never closed by the stream
  stream._destroy = function(err, cb) { cb(err); };
  if (kind === 'TTY') Object.assign(stream, ttyMethods(fd));
  return stream;
}
function ttyMethods() {
  return {
    isTTY: true, columns: Number(process.env.COLUMNS) || 80, rows: Number(process.env.LINES) || 24,
    getColorDepth: require('internal/tty').getColorDepth, hasColors: require('internal/tty').hasColors,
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
  let refed = true;
  const start = () => { watching = true; loop.watchFd(fd, 1, readSome, refed); };
  const stream = new Readable({
    highWaterMark: 65536,
    read() { if (watching) return; if (kind === 'FILE') loop.queuePending(readSome); else start(); },
    destroy(err, cb) { stop(); cb(err); },
  });
  stream.fd = fd;
  if (kind === 'TTY') { stream.isTTY = true; stream.isRaw = false; stream.setRawMode = () => stream; }
  stream.ref = () => { refed = true; if (watching) start(); return stream; };
  stream.unref = () => { refed = false; if (watching) start(); return stream; };
  stream.on('pause', () => { if (watching) stop(); });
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
