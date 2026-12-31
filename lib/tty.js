'use strict';
const net = require('net');
const { StreamHandle } = require('internal/stream_handle');
const { ErrnoException, codes: { ERR_INVALID_ARG_VALUE, ERR_INVALID_FD, ERR_TTY_INIT_FAILED } } = require('internal/errors');
const { getColorDepth, hasColors, windowSize, refreshSize } = require('internal/tty');

const isatty = function isatty(fd) { return Number.isInteger(fd) && fd >= 0 && fd <= 2147483647 && sys.isatty(fd); };

function openTty(fd) {
  if (fd >> 0 !== fd || fd < 0) throw new ERR_INVALID_FD(fd);
  // (libuv takes pipes and sockets as well)
  if (!sys.isatty(fd) && !['PIPE', 'TCP', 'UDP'].includes(require('internal/udp_handle').handleType(fd))) throw new ERR_TTY_INIT_FAILED({ errno: -22, code: 'EINVAL', message: 'invalid argument', syscall: 'uv_tty_init' });
  return new StreamHandle(fd, 'tty');
}

function ReadStream(fd, options) {
  if (!(this instanceof ReadStream)) return new ReadStream(fd, options);
  net.Socket.call(this, { readableHighWaterMark: 0, handle: openTty(fd), manualStart: true, ...options });
  this.isRaw = false;
  this.rawMode = false;
  this.isTTY = true;
}
Object.setPrototypeOf(ReadStream.prototype, net.Socket.prototype);
Object.setPrototypeOf(ReadStream, net.Socket);
ReadStream.prototype.setRawMode = function(mode) {
  if (typeof mode === 'string' && mode !== 'io' && mode !== 'raw') throw new ERR_INVALID_ARG_VALUE('mode', mode, "must be true, false, 'raw', or 'io'");
  const rawMode = typeof mode === 'string' ? mode : mode ? 'raw' : false;
  const err = this._handle ? sys.ttyMode(this._handle.fd, rawMode === 'io' ? 2 : rawMode === 'raw' ? 1 : 0) : 0;
  if (err < 0) { this.emit('error', new ErrnoException(err, 'setRawMode')); return this; }
  this.isRaw = rawMode !== false;
  this.rawMode = rawMode;
  return this;
};

function WriteStream(fd) {
  if (!(this instanceof WriteStream)) return new WriteStream(fd);
  net.Socket.call(this, { readableHighWaterMark: 0, handle: openTty(fd), manualStart: true });
  this._type = 'tty';
  const size = windowSize(fd);
  if (typeof size !== 'number') [this.columns, this.rows] = size;
}
Object.setPrototypeOf(WriteStream.prototype, net.Socket.prototype);
Object.setPrototypeOf(WriteStream, net.Socket);
WriteStream.prototype.isTTY = true;
WriteStream.prototype.getColorDepth = getColorDepth;
WriteStream.prototype.hasColors = hasColors;
WriteStream.prototype._refreshSize = function() { refreshSize(this, this._handle.fd); };
WriteStream.prototype.cursorTo = function(x, y, callback) { return require('readline').cursorTo(this, x, y, callback); };
WriteStream.prototype.moveCursor = function(dx, dy, callback) { return require('readline').moveCursor(this, dx, dy, callback); };
WriteStream.prototype.clearLine = function(dir, callback) { return require('readline').clearLine(this, dir, callback); };
WriteStream.prototype.clearScreenDown = function(callback) { return require('readline').clearScreenDown(this, callback); };
WriteStream.prototype.getWindowSize = function() { return [this.columns, this.rows]; };

module.exports = { isatty, ReadStream, WriteStream };
