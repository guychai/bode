// Matches as far back as deflate looks, right where its window moves on: each has to come out as it went in, in one piece and in many.
'use strict';
const zlib = require('zlib'), { createHash } = require('crypto');

let s = 7;
const byte = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s >>> 23; };
let looked = 0, wrong = 0;
const all = createHash('sha1');

for (let windowBits = 9; windowBits <= 15; windowBits++) {
  const w = 1 << windowBits, far = w - 262;
  for (const level of [1, 4, 5, 6, 9]) {
    for (const turn of [0, 1]) {
      // the window moves on when this place is reached
      const edge = 2 * w - 262 + turn * w;
      for (let near = -2; near <= 1; near++) {
        for (const less of [0, 1]) {
          const bytes = Buffer.from(Array.from({ length: edge + 90 }, byte));
          bytes.copy(bytes, edge + near, edge + near - far + less, edge + near - far + less + 9);
          const o = { level, windowBits }, packed = zlib.deflateRawSync(bytes, o);
          all.update(packed);
          looked++;
          let back;
          try { back = zlib.inflateRawSync(packed); } catch {}
          if (!back?.equals(bytes)) wrong++;
        }
      }
    }
  }
}
console.log(looked, 'looked at,', wrong, 'wrong', all.copy().digest('hex'));

(async () => {
  let wrong = 0;
  for (const windowBits of [9, 12, 15]) {
    const w = 1 << windowBits, edge = 2 * w - 262, bytes = Buffer.from(Array.from({ length: 5 * w }, byte));
    for (let at = edge; at < bytes.length - 300; at += w) bytes.copy(bytes, at - 1, at - 1 - (w - 262), at + 8);
    const z = zlib.createDeflateRaw({ windowBits }), got = [];
    z.on('data', (b) => got.push(b));
    const end = new Promise((resolve) => { z.on('end', resolve); });
    // (pieces that end shortly behind each such place, and go out at once)
    for (let at = 0, to = edge + 50; at < bytes.length; at = to, to += w) {
      z.write(bytes.subarray(at, to));
      await new Promise((resolve) => { z.flush(zlib.constants.Z_SYNC_FLUSH, resolve); });
    }
    z.end();
    await end;
    all.update(Buffer.concat(got));
    try { if (!zlib.inflateRawSync(Buffer.concat(got)).equals(bytes)) wrong++; } catch { wrong++; }
  }
  console.log('in pieces', wrong, 'wrong', all.digest('hex'));
})();
