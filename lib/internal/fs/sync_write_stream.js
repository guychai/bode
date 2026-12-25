'use strict';
// A stream that writes at once: what process.stdout and process.stderr are when they point to files.
const { Writable } = require('stream');
const { closeSync } = require('fs');
const { uvException } = require('internal/errors');

function SyncWriteStream(fd, options) {
  Writable.call(this, { autoDestroy: true });
  this.fd = fd;
  this.readable = false;
  this.autoClose = options?.autoClose === undefined ? true : options.autoClose;
}
Object.setPrototypeOf(SyncWriteStream.prototype, Writable.prototype);
Object.setPrototypeOf(SyncWriteStream, Writable);
SyncWriteStream.prototype._write = function(chunk, encoding, cb) {
  let r;
  try { r = require('internal/stdio').writeAll(this.fd, chunk); } catch (err) { cb(err); return; }
  if (r < 0) cb(uvException(r, 'write')); else cb();
};
SyncWriteStream.prototype._destroy = function(err, cb) {
  if (this.fd !== null && this.autoClose) closeSync(this.fd);
  this.fd = null;
  cb(err);
};
SyncWriteStream.prototype.destroySoon = SyncWriteStream.prototype.destroy;
module.exports = SyncWriteStream;
