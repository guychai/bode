'use strict';
// A write of a compression stream whose ranges are not inside their buffers, and one whose buffer is given away before its turn.
const zlib = require('zlib');
const input = Buffer.from('hello hello hello'), out = Buffer.alloc(100);
const attempt = (what, f) => { try { console.log(what, f()); } catch (e) { console.log(what, e.name, e.message); } };
for (const make of [zlib.createDeflateRaw, zlib.createInflateRaw, zlib.createBrotliCompress]) {
  const handle = make()._handle, sync = (...a) => handle.writeSync(0, ...a);
  attempt('sound', () => sync(input, 0, 0, out, 0, 100));
  attempt('at the ends', () => sync(input, input.length, 0, out, 99, 1));
  attempt('in a DataView', () => sync(new DataView(input.buffer, input.byteOffset, 4), 0, 0, new DataView(out.buffer, out.byteOffset, 9), 0, 9));
}
const given = new Uint8Array(new ArrayBuffer(5000)).fill(7), z = zlib.createDeflateRaw(), parts = [];
z.on('data', (d) => parts.push(d)).on('error', (e) => console.log('error', e.code)).on('end', () => console.log('ended', parts.length > 0));
z.write(given);
structuredClone(given, { transfer: [given.buffer] });
console.log('left', given.length);
z.end('more');
