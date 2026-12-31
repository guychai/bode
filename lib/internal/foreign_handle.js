'use strict';
// Handles that a program has made itself for a net.Socket, as packages do that answer connections without a network.
// They speak the language of Node's own handles: requests are objects, and what does not fit in a result is in a list of numbers that all share.
const kReadBytesOrError = 0, kArrayBufferOffset = 1, kBytesWritten = 2, kLastWriteWasAsync = 3, kLastWriteErr = 4;
const streamBaseState = new Int32Array(5);
class ShutdownWrap {}
class WriteWrap {}

/** What `onread` of such a handle has been called for: the number of bytes or an error, and the bytes. */
function readOf(data) {
  const n = streamBaseState[kReadBytesOrError];
  return [n, n <= 0 || !data ? undefined : ArrayBuffer.isView(data) ? Buffer.from(data) : Buffer.from(data, streamBaseState[kArrayBufferOffset], n)];
}

const kMethods = { '__proto__': null, 'latin1': 'writeLatin1String', 'binary': 'writeLatin1String', 'utf8': 'writeUtf8String', 'utf-8': 'writeUtf8String', 'ascii': 'writeAsciiString', 'ucs2': 'writeUcs2String', 'ucs-2': 'writeUcs2String', 'utf16le': 'writeUcs2String', 'utf-16le': 'writeUcs2String' };
/** The result is that of our handles: true when it is done at once, false when `done` will tell, else an error. Theirs is a number, or a request that is under way. */
function write(handle, many, data, encoding, done) {
  let r;
  if (typeof data === 'string' && kMethods[encoding] === undefined) data = Buffer.from(data, encoding);
  if (many) {
    // only bytes: a list of them; else each has its encoding behind it
    const { allBuffers } = data;
    data = allBuffers ? data.map((c) => c.chunk) : data.flatMap((c) => [c.chunk, c.encoding]);
    r = handle.writev(null, data, allBuffers);
  } else if (typeof data === 'string') r = handle[kMethods[encoding]](null, data);
  else r = handle.writeBuffer(null, data);
  if (typeof r === 'number') return r === 0 || r;
  const err = streamBaseState[kLastWriteErr];
  if (err !== 0) return err;
  r.handle = handle;
  r.oncomplete = function(status) { done(status, this.error); };
  r.async = true; r.bytes = streamBaseState[kBytesWritten]; r.buffer = typeof data === 'string' ? null : data; // which is needed until then
  const status = r.writeStatus;
  if (status !== null) { r.writeStatus = null; r.oncomplete(status); } // it was done before anybody could be told
  return false;
}
function shutdown(handle, done) {
  const req = new ShutdownWrap();
  req.oncomplete = done; req.handle = handle;
  return handle.shutdown(req);
}

/** What process.binding('stream_wrap') shows of it. */
const binding = { ShutdownWrap, WriteWrap, kReadBytesOrError, kArrayBufferOffset, kBytesWritten, kLastWriteWasAsync, kLastWriteErr, streamBaseState };
module.exports = { readOf, write, shutdown, binding };
