// Images written and read, at once and as streams. (pngjs goes on with an inflater of node:zlib by itself.)
const { PNG } = require('pngjs'), { createHash } = require('node:crypto');
const sum = (b) => createHash('sha1').update(b).digest('hex').slice(0, 16);
(async () => {
  for (const [width, height, options] of [[1, 1], [8, 8], [100, 100], [700, 300], [64, 64, { colorType: 2 }], [64, 64, { deflateLevel: 0 }], [300, 300, { filterType: 4 }], [33, 65, { colorType: 0 }]]) {
    const png = new PNG({ width, height });
    for (let i = 0; i < png.data.length; i++) png.data[i] = (i * 7) ^ (i >> 5);
    const packed = PNG.sync.write(png, options), back = PNG.sync.read(packed);
    const streamed = await new Promise((resolve, reject) => { new PNG(options).parse(packed, (e, p) => (e ? reject(e) : resolve(p))); });
    console.log(width, height, packed.length, sum(packed), sum(back.data), sum(streamed.data));
  }
  const packed = PNG.sync.write(new PNG({ width: 50, height: 50 }));
  for (const wrong of [packed.subarray(0, 60), Buffer.concat([packed.subarray(0, 50), Buffer.from([1, 2, 3]), packed.subarray(53)])]) try { PNG.sync.read(wrong); } catch (e) { console.log(e.message); }
})();
