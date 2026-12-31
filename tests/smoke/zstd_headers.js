'use strict';
// Damaged headers of zstd frames: which error they get, and that nothing is said before the whole header is there, however it comes in. Node prints the same.
const zlib = require('zlib');

const text = Buffer.from('the text '.repeat(40)), good = zlib.zstdCompressSync(text), magic = '28b52ffd';
const skip = Buffer.from('502a4d1803000000616263', 'hex');
const frames = {
  'a reserved bit': `${magic}4d00610900`, 'the same, cut': `${magic}fd`, 'the same, just whole': `${magic}0800`, 'the same with a size': `${magic}e8${'00'.repeat(8)}`, 'the same with a size, cut': `${magic}e8${'00'.repeat(7)}`,
  'a window of 512 GB': `${magic}00e8745600`, 'the largest window': `${magic}00f8`, 'a window of 4 GB': `${magic}00b0010000`, 'a window of 2 GB': `${magic}00a8010000`, 'a window of 3 GB': `${magic}00ac010000`, 'a window of 128 MB': `${magic}0088010000`,
  'only a descriptor': `${magic}00`, 'only the magic number': magic, 'half of it': magic.slice(0, 4), 'a dictionary': `${magic}2105000100`, 'another magic number': '28b52ffe00',
};
const all = { ...Object.fromEntries(Object.entries(frames).map(([k, v]) => [k, Buffer.from(v, 'hex')])), 'good': good, 'good, skipped, good': Buffer.concat([good, skip, good]), 'good, then a reserved bit': Buffer.concat([good, Buffer.from(frames['a reserved bit'], 'hex')]), 'skipped, then a window': Buffer.concat([skip, Buffer.from(frames['the largest window'], 'hex')]) };
const told = (e) => `${e.code} ${e.errno} ${e.message}`;
/** Gives a stream so many bytes at once. */
const stream = (bytes, step) => new Promise((resolve) => {
  const s = zlib.createZstdDecompress();
  let n = 0;
  s.on('data', (d) => { n += d.length; }).on('error', (e) => resolve(`${n} ${told(e)}`)).on('end', () => resolve(`${n} end`));
  for (let i = 0; i < bytes.length; i += step) s.write(bytes.subarray(i, i + step));
  s.end();
});
(async () => {
  for (const title in all) {
    let once;
    try { once = zlib.zstdDecompressSync(all[title]).length; } catch (e) { once = told(e); }
    console.log(`${title}\n  at once: ${once}\n  as a stream: ${await stream(all[title], 1e6)}\n  byte by byte: ${await stream(all[title], 1)}`);
  }
})();
