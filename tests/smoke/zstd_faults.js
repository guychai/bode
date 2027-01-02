'use strict';
// Which error damaged zstd frames get: what would be more than there is room for, wrong numbers of literals, and frames with a byte changed or missing. And small frames that
// ask for a window of up to 4 GB, which are fine, as long as they come as a whole. Node prints the same.
const zlib = require('zlib');
const at = (b, options) => { try { return `${zlib.zstdDecompressSync(b, options).length} bytes`; } catch (e) { return `${e.code} ${e.errno} ${e.message}`; } };
const stream = (pieces) => new Promise((done) => {
  const s = zlib.createZstdDecompress();
  let n = 0;
  s.on('data', (d) => { n += d.length; }).on('error', (e) => done(`${n} ${e.code}`)).on('end', () => done(`${n} end`));
  pieces.forEach((p, i) => (i === pieces.length - 1 ? s.end(p) : s.write(p)));
});
/** A frame: the bytes of its header, and blocks as [kind, size, bytes]. */
const frame = (head, ...blocks) => Buffer.from([0x28, 0xb5, 0x2f, 0xfd, ...head, ...blocks.flatMap(([kind, size, bytes], i) => {
  const v = size << 3 | kind << 1 | (i === blocks.length - 1 ? 1 : 0);
  return [v & 255, v >> 8 & 255, v >> 16, ...bytes];
})]);
const raw = (n, says = n) => [0, says, Array(n).fill(97)], same = (n) => [1, n, [98]], packed = (...bytes) => [2, bytes.length, bytes];
const sized = (n) => [0x60, n - 256 & 255, n - 256 >> 8], windowed = (w, n) => [0x40, w, n - 256 & 255, n - 256 >> 8];
const frames = {
  'one byte repeated': frame(sized(300), same(300)), 'more often than it says': frame(sized(300), same(301)), 'than there is room': frame(sized(300), same(20000)), 'than a block may': frame(sized(300), same(2000000)),
  'after another block': frame(sized(300), raw(200), same(16184)), 'and one more': frame(sized(300), raw(200), same(16185)), 'in a large frame': frame(sized(20000), same(20001)), 'fitting there': frame(sized(20000), same(20000)), 'the second there': frame(sized(20000), same(15000), same(5001)),
  'as it is, longer': frame(sized(300), raw(301)), 'longer than the room': frame(sized(300), raw(17000)), 'in a large frame, as it is': frame(sized(20000), raw(20001)), 'cut': frame(sized(300), raw(5, 17000)), 'another kind of block': frame(sized(300), [3, 17000, [1]]),
  'three literals, compressed in four': frame(sized(300), packed(0x36, 0x40, 0x01, 1, 1, 1, 1, 1, 1)), 'six of them': frame(sized(300), packed(0x66, 0x40, 0x01, 1, 1, 1, 1, 1, 1)), 'literals beyond the block': frame(sized(300), packed(0x0d, 0x20, 97, 0)), 'too many by one': frame(sized(300), packed(0xdd, 0x12, 97, 0)),
  'a match': frame(sized(260), packed(0x21, 97, 1, 0x54, 0, 0, 52 - 52 + 1)), 'nothing': frame([0x20, 0]), 'no content, one byte': frame([0x20, 0], same(1)),
  'a window of 128 MB': frame(windowed(0x88, 300), same(300)), 'of 144 MB': frame(windowed(0x89, 300), same(300)), 'of 2 GB': frame(windowed(0xa8, 300), same(300)), 'of 3.75 GB': frame(windowed(0xaf, 300), raw(100), same(200)), 'of 4 GB': frame(windowed(0xb0, 300), same(300)),
  'of 2 GB for more than there is room': frame(windowed(0xa8, 16385), same(16385)), 'for just as much': frame(windowed(0xa8, 16384), same(16384)), 'for less than it has': frame(windowed(0xa8, 300), same(301)),
};
(async () => {
  for (const name in frames) {
    const f = frames[name];
    console.log(`${name}: ${at(f)} | windows of 1 KB: ${at(f, { params: { [zlib.constants.ZSTD_d_windowLogMax]: 10 } })} | chunks of 100: ${at(f, { chunkSize: 100 })} | ${await stream([f])} | ${await stream([f.subarray(0, 9), f.subarray(9)])} | ${await stream([f, f])} | ${at(Buffer.concat([f, f]))}`);
  }
  // texts so short that their literals are in one stream: of four, the reference does not notice on newer processors that something is left
  // (a sequence that goes too far and is wrong in another way too is told as the one by Node, and the other by bode: both are one letter here)
  let x = 11;
  const random = (n) => { x = Math.imul(x, 1103515245) + 12345 & 0x7fffffff; return (x >>> 8) % n; }, letters = {};
  const texts = Array.from({ length: 24 }, (_, i) => zlib.zstdCompressSync(Array.from({ length: 2 + i * 2 }, () => (random(4) ? `ab${random(9)} the ` : String.fromCharCode(97 + random(26)))).join(''), { params: { [zlib.constants.ZSTD_c_checksumFlag]: i & 1 } }));
  for (let line = 0; line < 30; line++) {
    let said = '';
    for (let i = 0; i < 60; i++) {
      let b = Buffer.from(texts[random(24)]);
      for (let k = 1 + random(2); k-- > 0 && b.length > 6;) {
        const where = 4 + random(b.length - 4);
        switch (random(4)) { case 0: b[where] ^= 1 << random(8); break; case 1: b[where] = random(256); break; case 2: b = Buffer.concat([b.subarray(0, where), b.subarray(where + 1)]); break; default: b = b.subarray(0, where); }
      }
      const told = at(b);
      said += letters[told.replace(/^\d+ bytes/, 'read').replace('dstSize_tooSmall 70 Destination buffer is too small', 'corruption_detected 20 Data corruption detected')] ??= String.fromCharCode(65 + Object.keys(letters).length);
    }
    console.log(said);
  }
  console.log(letters);
})();
