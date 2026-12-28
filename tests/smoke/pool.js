// The thread pool under stress: random mixes of all kinds of jobs, whose results are compared with those of the synchronous functions,
// while buffers are changed, transferred and dropped, streams are closed, and the process ends in the middle.
//
//   bode tests/smoke/pool.js [runs] [first seed]     each run is a process of its own; the seeds that fail are printed
//   bode tests/smoke/pool.js child <seed> <mode>     one of them; the modes are `end` and `exit`
//   bode tests/smoke/pool.js busy                    whether the event loop goes on meanwhile
'use strict';
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { promisify } = require('node:util');

if (process.argv[2] === 'child') child(Number(process.argv[3]), process.argv[4]); else if (process.argv[2] === 'busy') busy(); else parent(Number(process.argv[2] ?? 12), Number(process.argv[3] ?? 1));

function parent(runs, first) {
  const { spawnSync } = require('node:child_process');
  const sizes = ['1', '2', '4', '16'], collections = [undefined, 'always,3000', 'mixed,1000', undefined];
  const failed = [];
  // removed here, because jobs may go on writing while a process ends
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-pool-'));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  for (let seed = first; seed < first + runs; seed++) {
    const mode = seed % 3 === 2 ? 'exit' : 'end';
    const env = { ...process.env, UV_THREADPOOL_SIZE: sizes[seed % 4], TMPDIR: dir };
    if (collections[(seed >> 2) % 4] !== undefined) env.BODE_GC = collections[(seed >> 2) % 4];
    const r = spawnSync(process.execPath, ['--expose-gc', __filename, 'child', String(seed), mode], { env, encoding: 'utf8', timeout: 120000 });
    if (r.status === (mode === 'exit' ? 7 : 0) && r.stderr === '') continue;
    failed.push(seed);
    console.log(`seed ${seed} (${mode}, ${env.UV_THREADPOOL_SIZE} threads, BODE_GC=${env.BODE_GC}): ${r.signal ?? r.status}\n${r.stderr.slice(0, 1500)}`);
  }
  assert.deepStrictEqual(failed, []);
  const r = spawnSync(process.execPath, [__filename, 'busy'], { encoding: 'utf8' });
  assert.strictEqual(r.stderr + r.stdout, 'ok\n');
  console.log(`ok: ${runs} runs`);
}

/** That the event loop goes on while each kind of job is done. */
async function busy() {
  const longest = async (what, start) => {
    let last = performance.now(), pause = 0;
    const look = () => { const now = performance.now(); pause = Math.max(pause, now - last); last = now; };
    const timer = setInterval(look, 1), begun = last;
    await start();
    look();
    clearInterval(timer);
    const took = performance.now() - begun;
    // what is given to a job may have to be copied first
    assert(took < 60 || pause < took * 0.75, `${what}: held up for ${pause.toFixed()} of ${took.toFixed()} ms`);
  };
  const data = crypto.randomBytes(4 << 20), large = Buffer.concat(Array(10).fill(data)), name = path.join(os.tmpdir(), `bode-pool-${process.pid}`);
  await longest('pbkdf2', () => promisify(crypto.pbkdf2)('a', 'b', 300000, 64, 'sha512'));
  await longest('generateKeyPair', () => promisify(crypto.generateKeyPair)('rsa', { modulusLength: 2048 }));
  await longest('digest', () => crypto.subtle.digest('SHA-512', large));
  await longest('gzip', () => promisify(zlib.gzip)(data));
  try {
    fs.writeFileSync(name, '');
    const h = fs.openSync(name, 'r+');
    fs.ftruncateSync(h, 300 << 20);
    fs.closeSync(h);
    await longest('readFile', () => fs.promises.readFile(name));
  } finally { fs.rmSync(name); }
  console.log('ok');
}

function child(seed, mode) {
  let s = seed * 2654435761 >>> 0 || 1;
  const next = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
  const below = (n) => next() % n, pick = (list) => list[below(list.length)];
  /** Bytes that compress a little. */
  const bytes = (n) => { const b = Buffer.allocUnsafeSlow(n), k = next(); for (let i = 0; i < n; i++) b[i] = (i * k >>> 13) & (i & 64 ? 255 : 15); return b; };
  const size = () => pick([0, 1, 100, 5000, 70000, 262144, 700000]);
  const same = (a, b, what) => assert(Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0, what);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-pool-'));
  let names = 0;
  const file = () => path.join(dir, `f${names++}`);
  // Node reads and writes the memory of a buffer in such a call to the end, even if it was freed meanwhile
  const daring = process.release.name !== 'node' || process.versions.bode !== undefined;
  /** What a program may do with a buffer that it has handed over. */
  const disturb = (b) => { switch (below(4)) { case 0: b.fill(1); break; case 1: if (b.length > 0) b.buffer.transfer(); break; case 2: if (b.length > 0) structuredClone(b.buffer, { transfer: [b.buffer] }); break; default: } };

  const keys = {
    ec: crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }), ed25519: crypto.generateKeyPairSync('ed25519'), rsa: crypto.generateKeyPairSync('rsa', { modulusLength: 1024 }), x25519: crypto.generateKeyPairSync('x25519'),
  };
  const jobs = {
    async pbkdf2() { const a = [String(next()), 'salt', 1 + below(3000), 1 + below(99), pick(['sha1', 'sha256', 'sha512'])]; same(await promisify(crypto.pbkdf2)(...a), crypto.pbkdf2Sync(...a)); },
    async scrypt() { const a = [String(next()), 'salt', 64, { N: 2 ** (1 + below(11)) }]; same(await promisify(crypto.scrypt)(...a), crypto.scryptSync(...a)); },
    async hkdf() { const a = ['sha256', bytes(20), bytes(9), 'info', 1 + below(300)]; same(await promisify(crypto.hkdf)(...a), crypto.hkdfSync(...a)); },
    async random() {
      const n = size(), b = await promisify(crypto.randomBytes)(n);
      assert.strictEqual(b.length, n);
      if (n > 1000) assert(new Set(b.subarray(0, 1000)).size > 100);
      const f = Buffer.alloc(1000), done = promisify(crypto.randomFill)(f, 100, 800);
      if (daring && below(3) === 0) f.buffer.transfer(); else { await done; assert(f.subarray(0, 100).every((x) => x === 0) && f.subarray(900).every((x) => x === 0) && f.subarray(100, 900).some((x) => x !== 0)); }
      await done;
      assert((await promisify(crypto.randomInt)(5, 9)) < 9);
    },
    async sign() {
      const kind = pick(['ec', 'ed25519', 'rsa']), { privateKey, publicKey } = keys[kind], alg = kind === 'ed25519' ? null : 'sha256', data = bytes(size()), given = Buffer.from(Uint8Array.prototype.slice.call(data).buffer);
      const signing = promisify(crypto.sign)(alg, given, privateKey);
      disturb(given);
      const sig = await signing;
      assert(crypto.verify(alg, data, publicKey, sig), kind);
      const copy = Buffer.from(Uint8Array.prototype.slice.call(sig).buffer), verifying = promisify(crypto.verify)(alg, data, publicKey, copy);
      copy.fill(0);
      assert.strictEqual(await verifying, true, kind);
    },
    async agree() {
      const other = await promisify(crypto.generateKeyPair)('x25519');
      same(await promisify(crypto.diffieHellman)({ privateKey: keys.x25519.privateKey, publicKey: other.publicKey }), crypto.diffieHellman({ privateKey: other.privateKey, publicKey: keys.x25519.publicKey }));
    },
    async primes() {
      const a = await promisify(crypto.generatePrime)(64 + below(100));
      assert.strictEqual(await promisify(crypto.checkPrime)(a), true);
      assert.strictEqual(await promisify(crypto.checkPrime)(91n), false);
    },
    async keys() {
      const { publicKey, privateKey } = await promisify(crypto.generateKeyPair)('ec', { namedCurve: pick(['P-256', 'P-384']) });
      assert(crypto.verify('sha256', 'x', publicKey, crypto.sign('sha256', 'x', privateKey)));
    },
    async digest() {
      const data = bytes(size()), given = Buffer.from(Uint8Array.prototype.slice.call(data).buffer), hashing = crypto.subtle.digest('SHA-256', given);
      disturb(given);
      same(await hashing, crypto.createHash('sha256').update(data).digest());
    },
    async cipher() {
      const name = pick(['AES-GCM', 'AES-CBC']), key = await crypto.subtle.generateKey({ name, length: 256 }, true, ['encrypt', 'decrypt']), alg = { name, iv: Buffer.alloc(16, 7) };
      const data = bytes(size()), given = Buffer.from(Uint8Array.prototype.slice.call(data).buffer), working = crypto.subtle.encrypt(alg, key, given);
      disturb(given);
      same(await crypto.subtle.decrypt(alg, key, await working), data, name);
    },
    async zip() {
      const [pack, unpack] = pick([['gzip', 'gunzip'], ['deflateRaw', 'inflateRaw'], ['brotliCompress', 'brotliDecompress'], ['zstdCompress', 'zstdDecompress']]);
      const data = bytes(size()), options = pack === 'brotliCompress' ? { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 3 } } : {};
      const packed = await promisify(zlib[pack])(data, options);
      // in Node too, zstd ends some streams differently in the two forms
      if (pack !== 'zstdCompress') same(packed, zlib[`${pack}Sync`](data, options), pack);
      same(await promisify(zlib[unpack])(packed), data, unpack);
    },
    /** A stream that is closed, or whose input goes away, while a thread works on it. */
    async broken() {
      const z = pick([zlib.createGzip, zlib.createBrotliCompress, zlib.createZstdCompress, zlib.createDeflate])(), data = bytes(700000);
      const closed = new Promise((resolve) => z.on('close', resolve));
      z.on('error', () => {});
      z.on('data', () => {});
      z.write(data);
      // the next step of a stream needs its input: one that has lost it is closed right away
      if (daring && below(2) === 0) disturb(data); else if (below(2) === 0) await new Promise(setImmediate);
      z.destroy();
      await closed;
    },
    async files() {
      const name = file(), data = bytes(size());
      await (below(2) === 0 ? fs.promises.writeFile(name, data) : promisify(fs.writeFile)(name, data));
      same(await fs.promises.readFile(name), data);
      same(fs.readFileSync(name), data);
      assert.strictEqual((await fs.promises.stat(name)).size, data.length);
      await fs.promises.copyFile(name, `${name}c`);
      let n = 0;
      for await (const chunk of fs.createReadStream(`${name}c`, { highWaterMark: pick([1000, 65536, 300000]) })) { same(chunk, data.subarray(n, n + chunk.length)); n += chunk.length; }
      assert.strictEqual(n, data.length);
      await Promise.all([fs.promises.unlink(name), fs.promises.rm(`${name}c`), fs.promises.rm(`${name}d`, { force: true })]);
      await assert.rejects(fs.promises.readFile(name), { code: 'ENOENT' });
    },
    async handles() {
      const h = await fs.promises.open(file(), 'w+'), a = bytes(1 + size()), b = bytes(1 + size());
      await h.writev([a, b]);
      const got = [Buffer.alloc(a.length), Buffer.alloc(b.length)];
      assert.strictEqual((await h.readv(got, 0)).bytesRead, a.length + b.length);
      same(got[0], a); same(got[1], b);
      // the bytes go somewhere, or nowhere, but not into memory of something else
      const room = Buffer.alloc(300000), reading = h.read(room, 0, 300000, 0), more = bytes(300000), writing = h.write(more, 0, 300000, 0);
      if (daring) { disturb(room); disturb(more); }
      await Promise.all([reading, writing]);
      await h.close();
    },
    async trees() {
      const top = file();
      // several of them make the same directories
      await Promise.all([1, 2, 3, 1, 2, 3, 1].map((i) => fs.promises.mkdir(`${top}/a${i}/b`, { recursive: true })));
      await Promise.all([1, 2, 3].map((i) => fs.promises.writeFile(`${top}/a${i}/b/c`, String(i))));
      await fs.promises.cp(top, `${top}x`, { recursive: true });
      assert.deepStrictEqual((await fs.promises.readdir(`${top}x`, { recursive: true })).sort(), (fs.readdirSync(top, { recursive: true })).sort());
      await fs.promises.rm(top, { recursive: true });
      assert(!fs.existsSync(top) && fs.existsSync(`${top}x`));
    },
    async nothing() { for (let i = 0, a; i < 2000; i++) a = [a, i, {}]; if (below(4) === 0) globalThis.gc(); },
  };
  const kinds = Object.keys(jobs);
  let left = 60;
  const worker = async () => { while (left-- > 0) { const kind = pick(kinds); try { await jobs[kind](); } catch (err) { console.error(kind); throw err; } } };
  Promise.all(Array.from({ length: 1 + below(12) }, worker)).then(() => { if (mode === 'exit') process.exitCode = 7; }, (err) => { console.error(err); process.exit(1); });
  if (mode === 'exit') setTimeout(() => process.exit(7), below(150));
}
