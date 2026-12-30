// What a decompressor leaves of its input once its output is full: the end of the stream is read with the last byte that there is room for. pngjs counts on that.
'use strict';
const zlib = require('node:zlib');
const bytes = Buffer.from(Array.from({ length: 700 }, (_, i) => (i * 7) ^ (i >> 3)));
const pack = { Inflate: zlib.deflateSync, InflateRaw: zlib.deflateRawSync, Gunzip: zlib.gzipSync };
for (const [name, f] of Object.entries(pack)) {
  for (const level of [0, 1, 9]) {
    for (const rooms of [[700], [1, 699], [350, 350], [701], [100, 1000], [699, 1, 5]]) {
      const packed = f(bytes, { level }), z = new zlib[name](), got = [];
      let at = 0;
      const left = rooms.map((room) => {
        const out = Buffer.alloc(room);
        z._handle.writeSync(zlib.constants.Z_FINISH, packed, at, packed.length - at, out, 0, room);
        const [roomAfter, leftAfter] = z._writeState;
        at = packed.length - leftAfter;
        got.push(out.subarray(0, room - roomAfter));
        return `${leftAfter} ${roomAfter}`;
      });
      console.log(name, level, rooms.join(), left.join(', '), Buffer.concat(got).equals(bytes));
    }
  }
}
// the next member of a gzip file is begun in the same call, and an error after the last byte is told with it
const two = Buffer.concat([zlib.gzipSync(bytes), zlib.gzipSync('more')]), z = new zlib.Gunzip(), out = Buffer.alloc(700);
z._handle.writeSync(0, two, 0, two.length, out, 0, 700);
console.log(z._writeState);
const wrong = zlib.deflateSync(bytes); wrong[wrong.length - 1] ^= 1;
try { zlib.inflateSync(wrong, { chunkSize: 700 }); } catch (e) { console.log(e.code, e.message); }
zlib.createInflate({ chunkSize: 700 }).on('data', (d) => console.log('data', d.length)).on('error', (e) => console.log(e.code, e.message)).end(wrong);
