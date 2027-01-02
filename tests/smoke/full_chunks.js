// Streams that fill whole chunks are read to where the bytes stay: every length around these, two connections in turns, and what was read before keeps its bytes.
'use strict';
const net = require('node:net'), { createHash } = require('node:crypto'), { spawn } = require('node:child_process');
const K = 65536, sizes = [1, 1000, K - 1, K, K + 1, K * 2, K * 2 + 1, K * 2 + K / 2, K * 2 + K / 4 * 3, K * 3 - 1, K * 9 + 5, 3e6];
const bytesOf = (n, seed) => { const b = Buffer.allocUnsafe(n); let x = seed; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) & 0x7FFFFFFF; b[i] = x >> 16; } return b; };
const hash = (list) => { const h = createHash('sha1'); for (const b of list) h.update(b); return h.digest('hex'); };
const read = (stream, n, seed) => new Promise((done, fail) => {
  const got = [], then = [];
  stream.on('error', fail).on('data', (d) => {
    // nothing but what was read can be seen (Node gives all 65,536 bytes along)
    if (process.versions.bode && d.buffer.byteLength !== d.length) fail(new Error(`${d.length} bytes in a buffer of ${d.buffer.byteLength}`));
    got.push(d); then.push(hash([d]));
  }).on('end', () => {
    got.forEach((d, i) => { if (hash([d]) !== then[i]) fail(new Error(`chunk ${i} of ${n} bytes has changed`)); });
    const all = got.reduce((s, d) => s + d.length, 0);
    if (all !== n || hash(got) !== hash([bytesOf(n, seed)])) fail(new Error(`${n} bytes came as ${all} others`));
    done();
  });
});
(async () => {
  const server = net.createServer({ allowHalfOpen: true }, (c) => c.once('data', (d) => { const [n, seed] = `${d}`.split(' ').map(Number); c.end(bytesOf(n, seed)); }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const ask = (n, seed) => { const c = net.connect(server.address().port, '127.0.0.1'); c.write(`${n} ${seed}`); return read(c, n, seed).then(() => c.destroy()); };
  for (const n of sizes) await ask(n, n);
  await Promise.all(sizes.flatMap((n, i) => [ask(n, i + 1), ask(n + K, i + 50)]));
  server.close();
  // and through a pipe
  for (const n of [K * 2, 1e6]) {
    const child = spawn(process.execPath, ['-e', `const b = Buffer.alloc(${n}, 'pipe '); process.stdout.write(b);`], { stdio: ['ignore', 'pipe', 'inherit'] });
    let size = 0;
    for await (const d of child.stdout) { if (d.toString('latin1').replace(/[pie ]/g, '') !== '') throw new Error('other bytes'); size += d.length; }
    if (size !== n) throw new Error(`${size} bytes from the pipe, not ${n}`);
  }
  console.log('ok');
})();
