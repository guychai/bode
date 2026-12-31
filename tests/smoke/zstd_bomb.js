// A few bytes of zstd can stand for very much. What nobody has read yet takes no memory, and `maxOutputLength` holds before all of it is there.
const zlib = require('node:zlib'), http = require('node:http');
const blocks = 3000, size = 131072, le = (v, n) => Array.from({ length: n }, (_, i) => (v >> (8 * i)) & 255);
const frame = [0x28, 0xb5, 0x2f, 0xfd, 0, 0x58];
for (let i = 1; i <= blocks; i++) frame.push(...le((size << 3) | 2 | (i === blocks ? 1 : 0), 3), 0x61); // the same byte, 131072 times
const bomb = Buffer.from(frame);
const least = process.resourceUsage().maxRSS, grown = () => (process.resourceUsage().maxRSS - least < 150 * 1024 ? 'little memory' : 'much memory');
const server = http.createServer((req, res) => { res.setHeader('content-encoding', 'zstd'); res.end(bomb); }).listen(0, '127.0.0.1', async () => {
  console.log(bomb.length, 'bytes for', blocks * size);
  try { zlib.zstdDecompressSync(bomb, { maxOutputLength: 1e6 }); } catch (e) { console.log(e.code, grown()); }
  const z = zlib.createZstdDecompress();
  z.end(bomb);
  let n = 0;
  for await (const chunk of z) { n += chunk.length; if (n > 1e6) break; }
  console.log('stream', z.destroyed, grown());
  const res = await fetch(`http://127.0.0.1:${server.address().port}/`), reader = res.body.getReader(), { value } = await reader.read();
  await new Promise((done) => setTimeout(done, 50));
  console.log('fetch', value.every((b) => b === 0x61), grown());
  await reader.cancel();
  // all of it, in the end
  let sum = 0;
  for await (const chunk of zlib.createZstdDecompress().end(bomb)) sum += chunk.length;
  console.log(sum === blocks * size, grown());
  // several frames, cut anywhere
  const three = Buffer.concat([zlib.zstdCompressSync('one '), zlib.zstdCompressSync('x'.repeat(300000)), zlib.zstdCompressSync(' three')]);
  for (const step of [1, 3, 7, three.length]) {
    const d = zlib.createZstdDecompress(), out = [];
    d.on('data', (c) => out.push(c));
    for (let i = 0; i < three.length; i += step) d.write(three.subarray(i, i + step));
    await new Promise((done) => d.on('end', done).end());
    console.log(step === three.length ? 'whole' : step, Buffer.concat(out).equals(Buffer.from(`one ${'x'.repeat(300000)} three`)));
  }
  process.exit();
});
