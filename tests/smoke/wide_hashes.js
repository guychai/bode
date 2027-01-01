// SHA-512 and its shorter relatives with all lengths, in one piece and in many, whole and as a key's hash: by machine code where the processor has the instructions, and
// without it (--jitless). Two blocks go side by side there, so that every number of blocks counts, and where data begin.
const c = require('node:crypto'), { spawnSync } = require('node:child_process');
const data = Buffer.alloc(5000);
for (let i = 0, x = 1; i < data.length; i++) data[i] = (x = (x * 48271) % 2147483647) >> 7;
for (const name of ['sha384', 'sha512', 'sha512-224', 'sha512-256']) {
  const all = c.createHash(name), pieces = c.createHash(name), keyed = c.createHash(name);
  for (let n = 0; n < 1100; n++) {
    const piece = data.subarray(n % 67, n % 67 + n), sum = c.createHash(name).update(piece).digest();
    all.update(sum);
    // the same in two parts, the first of any length
    const parts = c.createHash(name).update(piece.subarray(0, n * 7919 % (n + 1)));
    pieces.update(parts.copy().update(piece.subarray(n * 7919 % (n + 1))).digest());
    if (!sum.equals(c.hash(name, piece, 'buffer'))) throw new Error(`${name} of ${n} bytes`);
    keyed.update(c.createHmac(name, data.subarray(0, n % 300)).update(piece).digest());
  }
  const sums = all.digest('hex');
  console.log(name, sums, pieces.digest('hex') === sums, keyed.digest('hex'));
  console.log(name, c.createHash(name).update(data).digest('base64'), c.pbkdf2Sync('password', data.subarray(0, 200), 300, 150, name).toString('base64'), Buffer.from(c.hkdfSync(name, 'key', 'salt', 'info', 100)).toString('base64'));
}
c.pbkdf2('password', 'salt', 1000, 64, 'sha512', (error, key) => {
  console.log(error, key.toString('hex'));
  if (process.argv[2]) return;
  // (both have the one text beside this file to be the same as)
  const without = spawnSync(process.execPath, ['--jitless', __filename, 'again']).stdout.toString();
  console.log(without.split('\n').length, c.hash('sha256', without));
});
