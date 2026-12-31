// Many compression streams at a time, as a server with thousands of WebSockets has them: each keeps what is its own, places are taken again, and one more does not cost more for all the others.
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

  const open = [], cost = (n) => {
    let least = Infinity;
    for (let k = 0; k < 7; k++) {
      const from = process.cpuUsage().user;
      for (let j = 0; j < n; j++) new zlib.InflateRaw({ chunkSize: 64 }).close();
      least = Math.min(least, process.cpuUsage().user - from);
    }
    return least / n;
  };
  const few = cost(300);
  while (open.length < 40000) open.push(new zlib.InflateRaw({ chunkSize: 64 }));
  const many = cost(300);
  assert(many < few * 6 + 20, `one more stream takes ${few} us, and ${many} with ${open.length} open`);
  assert.strictEqual(String(await step(open[39999], zlib.deflateRawSync('the last'))), 'the last');
  for (const s of open) s.close();
  console.log('ok');
})();
