// Headers of gzip with all their fields, whole and in pieces; long names are read as they come.
const zlib = require('node:zlib');
const body = zlib.gzipSync('hello');
const head = (flags, ...fields) => Buffer.concat([Buffer.from([31, 139, 8, flags, 0, 0, 0, 0, 0, 3]), ...fields]);
const sum = (b) => { const s = Buffer.alloc(2); s.writeUInt16LE(zlib.crc32(b) & 0xffff); return Buffer.concat([b, s]); };
const extra = Buffer.from([3, 0, 1, 0, 2]), name = Buffer.from('name\0'), comment = Buffer.from('a comment\0');
const cases = {
  plain: head(0), text: head(1), extra: head(4, extra), name: head(8, name), comment: head(16, comment), all: sum(head(31, extra, name, comment)),
  sum: sum(head(2)), wrong: head(2, Buffer.from([1, 2])), reserved: head(32), 'empty extra': head(4, Buffer.from([0, 0])), 'empty name': head(8, Buffer.from([0])),
  method: Buffer.from([31, 139, 7, 0, 0, 0, 0, 0, 0, 0]), magic: Buffer.from([31, 138, 8, 0, 0, 0, 0, 0, 0, 0]),
};
function pieces(data, size) {
  return new Promise((resolve) => {
    const z = zlib.createGunzip(), out = [];
    z.on('data', (d) => out.push(d)).on('end', () => resolve(Buffer.concat(out).toString())).on('error', (e) => resolve(`${e.code} ${e.message}`));
    for (let i = 0; i < data.length; i += size) z.write(data.subarray(i, i + size));
    z.end();
  });
}
(async () => {
  for (const [title, h] of Object.entries(cases)) {
    const data = Buffer.concat([h, body.subarray(10)]);
    let whole;
    try { whole = zlib.gunzipSync(data).toString(); } catch (e) { whole = `${e.code} ${e.message}`; }
    console.log(`${title}: ${whole}, by 1: ${await pieces(data, 1)}, by 7: ${await pieces(data, 7)}, two: ${await pieces(Buffer.concat([data, data]), 5)}`);
    try { zlib.gunzipSync(h.subarray(0, h.length - 1)); } catch (e) { console.log(`  cut: ${e.code}`); }
  }
  const z = zlib.createGunzip();
  z.on('data', (d) => console.log(`after a long name: ${d}`));
  z.write(head(8));
  const chunk = Buffer.alloc(65536, 97), start = performance.now();
  let n = 0;
  (function more() {
    if (n++ < 1500) z.write(chunk, more);
    else { z.end(Buffer.concat([Buffer.from([0]), body.subarray(10)])); z.on('end', () => console.log(performance.now() - start < 20000 ? 'in time' : 'too slow')); }
  })();
})();
