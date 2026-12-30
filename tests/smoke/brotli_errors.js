// Which error a wrong Brotli stream gives, and after which byte: as Google's decoder in Node, which notes a wrong length when its
// buffer is full or the input pauses, and the symbols of a short prefix code only when all of them are read.
const assert = require('assert'), zlib = require('zlib');
/** The error or the end, and how many pieces it took. */
const pieces = (all) => new Promise((resolve) => {
  const d = zlib.createBrotliDecompress();
  let n = 0, over = false;
  const tell = (what) => { if (!over) { over = true; resolve(`${n} ${what}`); } };
  d.resume();
  d.on('error', (err) => tell(err.code.replace('ERR__ERROR_FORMAT_', '')));
  d.on('end', () => tell('end'));
  const next = () => { if (over) return; if (n === all.length) d.end(); else d.write(all[n++], next); };
  next();
});
const cases = [
  ['0310906103', '5 Z_BUF_ERROR', '1 Z_BUF_ERROR'],
  ['1b1600788d946ede4455869668206fb5483c7540098923', '23 BLOCK_LENGTH_1', '1 BLOCK_LENGTH_1'],
  ['0b05800102030401020304fafa0123', '15 PADDING_2', '1 PADDING_2'],
  ['8b01806162616203', '8 end', '1 end'],
  ['1b1600f88c946ede455586966c206f35483c7540098823', '16 HUFFMAN_SPACE', '1 HUFFMAN_SPACE'],
  ['1b1600fa8d946ede445586966c206f35483c7540098923', '8 CL_SPACE', '1 CL_SPACE'],
  ['1b1600e88d946ede445586966c206f35483c7540099923', '21 SIMPLE_HUFFMAN_ALPHABET', '1 SIMPLE_HUFFMAN_ALPHABET'],
  ['1b2700f8a5c3c4cec8d4038f0402a106', '16 DISTANCE', '1 DISTANCE'],
  ['1b1600788d946ede445586966c206f354c3c7540098d23', '22 BLOCK_LENGTH_1', '1 BLOCK_LENGTH_2'],
  ['1b2700f8a5c3c4c6c8d403cf0402e10c', '15 BLOCK_LENGTH_2', '1 BLOCK_LENGTH_2'],
  ['1b1600f88d946ede4c5586966c206f35483c7540098923', '10 CONTEXT_MAP_REPEAT', '1 CONTEXT_MAP_REPEAT'],
  ['1b2700f8a5c3c4c6c8d4030f0402f10c', '13 SIMPLE_HUFFMAN_SAME', '1 SIMPLE_HUFFMAN_SAME'],
  ['4b05800102030401020304fafa0103', '4 EXUBERANT_NIBBLE', '1 EXUBERANT_NIBBLE'],
  ['1b1600f88d946ede445586966c206f31483c7540098923', '21 TRANSFORM', '1 TRANSFORM'],
  ['1b2700f8a5c3c6c6c8d4038f0402a10c', '10 SIMPLE_HUFFMAN_SAME', '1 SIMPLE_HUFFMAN_SAME'],
  ['1b1600f88d946ede445586966c206f35483d7540098923', '23 DICTIONARY', '1 DICTIONARY'],
  ['1b1600f88d946ede445c86966c206f35483c7540098923', '23 Z_BUF_ERROR', '1 Z_BUF_ERROR'],
  ['1b1600f88d946ede445586966c206f35483c7540098b23', '23 BLOCK_LENGTH_1', '1 BLOCK_LENGTH_1'],
  ['1b1600f88d946ede445586966c206f35483c7440098923', '23 Z_BUF_ERROR', '1 Z_BUF_ERROR'],
  ['6b05800102030401020204fafa0103', '3 PADDING_1', '1 PADDING_1'],
  ['1b2700f8a5c3c4c6c8f4238f1402a10c', '15 SIMPLE_HUFFMAN_SAME', '1 SIMPLE_HUFFMAN_SAME'],
  ['1b2700f8a5d3c6c6c8d4038f0402a10c', '10 SIMPLE_HUFFMAN_SAME', '1 SIMPLE_HUFFMAN_SAME'],
  ['1b1600f88d946ede445586966c206f35483c7440098923', '23 Z_BUF_ERROR', '1 Z_BUF_ERROR'],
];
(async () => {
  for (const [hex, slow, fast] of cases) {
    const b = Buffer.from(hex, 'hex');
    assert.deepStrictEqual([hex, await pieces(Array.from(b, (_, i) => b.subarray(i, i + 1))), await pieces([b])], [hex, slow, fast]);
  }
  console.log('ok');
})();
