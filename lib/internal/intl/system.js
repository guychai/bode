'use strict';
// The files of the system that Intl reads. They are read whatever the permission model allows, as Node.js brings its own.
function readFile(path) {
  const fd = sys.open(path, 0o2000000, 0);
  if (fd < 0) throw new Error(`cannot read ${path}`);
  const chunks = [];
  try { for (;;) { const chunk = new Uint8Array(8192), n = sys.read(fd, chunk, 0, chunk.length, -1); if (n <= 0) break; chunks.push(chunk.subarray(0, n)); } } finally { sys.close(fd); }
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
/** The text that was deflated into some base64. */
function inflate(text, size) {
  const { Buffer } = require('buffer'), bytes = Buffer.from(text, 'base64'), out = Buffer.allocUnsafeSlow(size), id = sys.zlibNew(6, 15, 0, 0, 0, undefined, false);
  sys.zlibWrite(id, 4, bytes, 0, bytes.length, out, 0, size);
  sys.zlibClose(id);
  const s = out.utf8Slice();
  out.buffer.transfer(0); // half of what is read at the start would lie around until the collector runs
  return s;
}
module.exports = { inflate, readFile, readLink: (path) => String.fromCharCode(...new Uint8Array(sys.readlink(path))) };
