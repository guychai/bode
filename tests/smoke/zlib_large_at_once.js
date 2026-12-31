'use strict';
// A large input that is given at once is read in pieces: the same comes out, wherever the data end and whatever follows, and the time does not grow with the square of the size.
const zlib = require('zlib');
const { createHash } = require('crypto');
let seed = 1;
/** Bytes that do not get smaller, the same ones each time. */
const noise = (n) => Buffer.concat(Array.from({ length: Math.ceil(n / 64) }, () => createHash('sha512').update(`${seed++}`).digest())).subarray(0, n);
const tell = (f) => { try { const b = f(); return `${b.length} ${createHash('md5').update(b).digest('hex').slice(0, 8)}`; } catch (e) { return `${e.code} ${e.message}`; } };
const forms = { gzip: ['gzipSync', 'gunzipSync'], unzip: ['gzipSync', 'unzipSync'], deflate: ['deflateSync', 'inflateSync'], raw: ['deflateRawSync', 'inflateRawSync'], brotli: ['brotliCompressSync', 'brotliDecompressSync'], zstd: ['zstdCompressSync', 'zstdDecompressSync'] };
const brotli = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 2 } };

for (const [name, [pack, unpack]] of Object.entries(forms)) {
  const options = name === 'brotli' ? brotli : {}, plain = Buffer.concat([noise(90000), Buffer.alloc(300000, 'abcdefg '), noise(20000)]), packed = zlib[pack](plain, options);
  console.log(name, zlib[unpack](packed).equals(plain), zlib[unpack](packed, { chunkSize: 100 * 1024 }).equals(plain), zlib[unpack](packed, { chunkSize: 1000 }).equals(plain));
  // cut off; too much; damaged
  console.log(' ', tell(() => zlib[unpack](packed.subarray(0, 40000))), '|', tell(() => zlib[unpack](packed.subarray(0, -1))));
  for (const tail of [Buffer.alloc(3), Buffer.alloc(70000), Buffer.from('x'), noise(70000)]) console.log(' ', tail.length, tell(() => zlib[unpack](Buffer.concat([packed, tail]))));
  const wrong = Buffer.from(packed); wrong.fill(0xff, 70000, 70020);
  console.log('  damaged', tell(() => zlib[unpack](wrong)).split(' ')[0]);
}

// members of gzip, and frames, that end at and around the places where a piece ends
for (const [pack, unpack, options] of [['gzipSync', 'gunzipSync', { level: 0 }], ['zstdCompressSync', 'zstdDecompressSync', {}]]) {
  for (const over of [-9, -8, -7, -4, -1, 0, 1, 5]) {
    let n = 32700; const base = noise(33000);
    while (zlib[pack](base.subarray(0, n), options).length !== 32768 + over && n < 33000) n++;
    const first = zlib[pack](base.subarray(0, n), options), all = Buffer.concat([first, zlib[pack](Buffer.from('second')), zlib[pack](Buffer.alloc(40000, 'x'))]);
    console.log(unpack, over, n < 33000 ? first.length - 32768 : 'none', tell(() => zlib[unpack](all)), '|', tell(() => zlib[unpack](Buffer.concat([first, Buffer.alloc(9)]))), '|', tell(() => zlib[unpack](Buffer.concat([first, Buffer.from('junk')]))));
  }
}

// 8 times as much may take 8 times as long, not 64 times (time of the processor: others may be at work)
const time = (n) => {
  const b = zlib.gzipSync(noise(n), { level: 0 });
  let best = Infinity;
  for (let i = 0; i < 4; i++) { const t = process.cpuUsage(); zlib.gunzipSync(b); const { user, system } = process.cpuUsage(t); best = Math.min(best, user + system); }
  return best;
};
time(1e6);
console.log('linear', time(12e6) < 30 * time(1.5e6) + 20000);
