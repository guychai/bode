// What zstd says of blocks that end too early, and of bytes behind a frame: some may belong to another one, and count as read until one does not fit.
const zlib = require('zlib');
const run = (pieces, options) => new Promise((done) => {
  const s = zlib.createZstdDecompress(options);
  let n = 0;
  s.on('data', (d) => { n += d.length; }).on('error', (e) => done(`${n} ${e.code} ${e.errno}`)).on('end', () => done(`${n} end ${s.bytesWritten}`));
  pieces.forEach((p, i) => (i === pieces.length - 1 ? s.end(p) : s.write(p)));
});
const bytes = (b) => [...b].map((x) => Buffer.from([x]));
const atOnce = (b, options) => { try { const { buffer, engine } = zlib.zstdDecompressSync(b, { ...options, info: true }); return `${buffer.length} ${engine.bytesWritten}`; } catch (e) { return e.code; } };

(async () => {
  for (const [name, frame] of [['abc', zlib.zstdCompressSync('abc')], ['empty', zlib.zstdCompressSync('')]]) {
    for (const hex of ['51', '512a', '512a4d', '512a4d18', '512a4d180000', '512a4d1800000000', '28', '28b5', '28b52f', '28b52ffd', '28b52ffd00', '58', '5800', '00', '5800000000', '2800000000', '512a4d00', '512a4d19000000']) {
      const more = Buffer.from(hex, 'hex');
      console.log(name, hex, '|', await run([Buffer.concat([frame, more])]), '|', await run([frame, more]), '|', await run([frame, more, Buffer.from('ab')]), '|', await run([frame, ...bytes(more)]), '|', atOnce(Buffer.concat([frame, more])));
      const rejects = { rejectGarbageAfterEnd: true };
      console.log('rejected', name, hex, '|', await run([Buffer.concat([frame, more])], rejects), '|', await run([frame, more], rejects), '|', await run([frame, ...bytes(more)], rejects), '|', atOnce(Buffer.concat([frame, more]), rejects));
    }
  }
  // a frame of one compressed block: literals as they are, repeated or compressed, and what there is of the sequences
  for (const hex of ['', '08', '0861', '086100', '08610000', '086101', '08618', '086180', '08618000', '08618001', '0861ff', '0861ff00', '0861ff0000', '0861ff000000', '08610103', '08610154', '18616263', '1861626300', '186162', '0961', '096100', '096101', '0d0061', '0d006100', '1c000061', '02', '0200000000', '024000006100', 'ffffffffff', '0300000000']) {
    const block = Buffer.from(hex.length % 2 ? `${hex}0` : hex, 'hex'), size = block.length << 3 | 5;
    // with a window of 1 KB, for 200 and 256 bytes, and for one: then the block is larger than it may be, which is told in another way if the frame is there as a whole
    for (const head of [[0, 0], [0x20, 200], [0x60, 0, 0], [0x20, 1]]) {
      const frame = Buffer.concat([Buffer.from([0x28, 0xb5, 0x2f, 0xfd, ...head, size & 255, size >> 8, 0]), block]);
      console.log('block', hex, head.join(), '|', await run([frame]), '|', await run([frame.subarray(0, 9), frame.subarray(9)]), '|', await run(bytes(frame)), '|', atOnce(frame));
    }
  }
})();
