// Many compression streams at a time, as a server with thousands of WebSockets has them: each keeps what is its own, and places are taken again. (What they cost is in memory_zlib_streams.js.)
const assert = require('assert'), zlib = require('zlib');
const text = (i) => `message ${i} `.repeat(3 + (i % 5));
const step = (s, data) => new Promise((resolve, reject) => {
  const parts = [], on = (b) => parts.push(b);
  s.on('data', on).once('error', reject);
  s.write(data);
  s.flush(zlib.constants.Z_SYNC_FLUSH, () => { s.off('data', on).off('error', reject); resolve(Buffer.concat(parts)); });
});
(async () => {
  // numbers that are given back and taken again, also by those that are closed twice or while they work
  const pairs = Array.from({ length: 60 }, () => [zlib.createDeflateRaw(), zlib.createInflateRaw()]);
  for (let round = 0; round < 6; round++) {
    await Promise.all(pairs.map(async ([d, i], n) => assert.strictEqual(String(await step(i, await step(d, text(n * 100 + round)))), text(n * 100 + round))));
    for (let n = round; n < pairs.length; n += 7) {
      const [d, i] = pairs[n];
      if (round % 2) { d.write('lost'); d.flush(() => {}); }
      d.close(); d.close(); i.close(); i.destroy();
      if (round % 3 === 0) assert.strictEqual(String(zlib.gunzipSync(zlib.gzipSync(text(n)))), text(n));
      pairs[n] = [zlib.createDeflateRaw({ level: 1 + (n % 9) }), zlib.createInflateRaw()];
    }
  }
  for (const [d, i] of pairs) { d.close(); i.close(); }
  console.log('ok');
})();
