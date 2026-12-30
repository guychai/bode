// Addons that were built here from their sources.
const fs = require('fs'), os = require('os'), path = require('path'), { promisify } = require('util');
const failed = async (f) => { try { await f(); return 'no error'; } catch (e) { return [e.name, e.code, e.message.split('\n')[0]]; } };
const uses = {
  async 'better-sqlite3'(D) { const d = new D(':memory:'); d.exec('create table t(a)'); const i = d.prepare('insert into t values (?)'); d.transaction(() => { for (let k = 0; k < 999; k++) i.run(k); })(); return [d.prepare('select sum(a) s, count(*) n from t').get(), await failed(() => d.exec('nope'))]; },
  async sqlite3(m) {
    const d = new m.Database(':memory:'), log = []; d.on('trace', (s) => log.push(s));
    const run = (s, ...a) => new Promise((r, no) => d.run(s, ...a, function (e) { e ? no(e) : r([this.lastID, this.changes]); })), all = promisify(d.all.bind(d));
    await run('create table t(a integer primary key, b text, c blob)');
    const r = [await run('insert into t(b, c) values (?, ?), ($x, null)', { 1: 'x', 2: Buffer.from('q'), $x: 'y' }), await all('select * from t'), await failed(() => run('nope'))];
    const s = d.prepare('select ? + ? as n'); r.push(await new Promise((ok) => s.get(1, 2, (e, v) => ok(v)))); s.finalize();
    d.serialize(() => { d.run('insert into t(b) values (1)'); d.each('select b from t', (e, row) => r.push(row), (e, n) => r.push(n)); });
    await new Promise((ok) => d.close(ok));
    return [r, log.length];
  },
  async 'node-pty'(m) {
    const p = m.spawn('/bin/bash', ['--norc', '--noprofile'], { cols: 91, rows: 33, env: { PS1: '> ', TERM: 'dumb', PATH: process.env.PATH }, cwd: '/' });
    let out = ''; p.onData((d) => { out += d; });
    const until = async (t) => { while (!out.includes(t)) await new Promise((r) => setTimeout(r, 10)); };
    p.write('stty size; pwd; echo do"ne"\r'); await until('\ndone'); p.resize(50, 20); p.write('stty size; echo ag"ain"\r'); await until('\nagain'); p.write('exit 3\r');
    return [await new Promise((r) => p.onExit(r)), /33 91/.test(out), /20 50/.test(out), p.pid > 1];
  },
  'cpu-features': (m) => [m().arch, typeof m().flags.sse2],
  async ssh2({ Client, Server, utils }) {
    const key = utils.generateKeyPairSync('ed25519'), rsa = utils.generateKeyPairSync('rsa', { bits: 2048 }), log = [];
    const s = new Server({ hostKeys: [key.private, rsa.private] }, (c) => c.on('authentication', (x) => { log.push(x.method); x.method === 'password' && x.password === 'pw' ? x.accept() : x.reject(['password']); })
      .on('ready', () => c.on('session', (a) => a().on('exec', (b, _, i) => { const h = b(); h.write(`ran ${i.command}`); h.stderr.write('err'); h.pipe(h); h.on('end', () => { h.exit(4); h.end(); }); }))).on('error', (e) => log.push(e.message)));
    await new Promise((r) => s.listen(0, '127.0.0.1', r));
    for (const cipher of ['aes128-gcm@openssh.com', 'chacha20-poly1305@openssh.com', 'aes256-ctr']) {
      const c = new Client();
      await new Promise((r, no) => c.on('ready', r).on('error', no).connect({ port: s.address().port, host: '127.0.0.1', username: 'u', password: 'pw', algorithms: { cipher: [cipher] } }));
      log.push(await new Promise((r) => c.exec('ls', (e, h) => { let o = ''; h.on('data', (d) => { o += d; }).on('exit', (code) => { o += code; }).on('close', () => r([o.length, o.slice(0, 6), o.slice(-1)])); h.stderr.on('data', () => {}); h.end('x'.repeat(200000)); })));
      c.end();
    }
    s.close();
    return [log, require('ssh2/lib/protocol/crypto').bindingAvailable];
  },
  async re2(R) { const x = new R('(\\w+)@(?<h>\\w+)', 'gu'); return [[...'a@b é@d c@d'.matchAll(x)].map((m) => [m.index, { ...m.groups }]), 'a@b'.replace(x, '$2:$1'), await failed(() => new R('(a)\\1'))]; },
  async 'isolated-vm'(m) { const i = new m.Isolate(); const c = await i.createContext(); return [await c.eval('1 + 1')]; },
  farmhash: (m) => [m.hash32('test'), m.fingerprint64(Buffer.from('test'))],
  microtime: (m) => [Number.isInteger(m.now()), m.nowStruct().length],
  async '@mongodb-js/zstd'(m) { const c = await m.compress(Buffer.from('ab'.repeat(999)), 9); return [c.length, (await m.decompress(c)).length, await failed(() => m.decompress(Buffer.from('nope')))]; },
  'hnswlib-node'(m) { const h = new m.HierarchicalNSW('l2', 2); h.initIndex(10); for (let i = 0; i < 9; i++) h.addPoint([i, i], i); return h.searchKnn([4.1, 4.1], 3); },
  deasync(m) { let v = 0; setTimeout(() => { v = 7; }, 20); m.loopWhile(() => v === 0); return [v, m((a, cb) => setImmediate(cb, null, a * 2))(21)]; },
  sleep(m) { const t = Date.now(); m.msleep(30); return Date.now() - t >= 29; },
  async 'lzma-native'(m) { const c = await m.compress('hey '.repeat(500)); return [c.length < 200, (await m.decompress(c)).length, m.crc32('a')]; },
  async diskusage(m) { const r = await m.check('/'); return [r.total >= r.free, await failed(() => m.check('/nope'))]; },
  'raw-socket': (m) => m.createChecksum(Buffer.from('abcd')),
  'bigint-buffer': (m) => [m.toBigIntBE(Buffer.from('0102030405060708090a', 'hex')), m.toBufferLE(258n, 4)],
  secp256k1(m) { const k = Buffer.alloc(32, 7), p = m.publicKeyCreate(k), s = m.ecdsaSign(Buffer.alloc(32, 9), k); return [Buffer.from(p).toString('hex'), Buffer.from(s.signature).toString('hex'), m.ecdsaVerify(s.signature, Buffer.alloc(32, 9), p)]; },
  keccak: (m) => m('keccak256').update('a').digest('hex'),
  'xxhash-addon'(m) { const h = new m.XXHash3(Buffer.from([0, 0, 0, 1])); h.update(Buffer.from('ab')); return [h.digest().toString('hex'), m.XXHash128.hash(Buffer.from('ab')).toString('hex')]; },
  async cmake() {
    const m = require('./cmake/build/Release/tick.node'), c = new m.Counter(2), steps = [];
    const r = [c.add(3).add('4').n, m.Counter.kind, c, Object.getOwnPropertyNames(m.Counter.prototype), await failed(() => new m.Counter('x')), await failed(() => m.Counter())];
    r.push(await new Promise((ok) => m.start((e) => ok([e, steps.length > 0]), (n) => steps.push(n), false)), await new Promise((ok) => m.start((e) => ok(e.message), () => {}, true)));
    const got = []; await new Promise((ok) => m.ticks((n) => { got.push(n); if (n === 49) ok(); }, 50));
    return [...r, got.length, got.at(-1)];
  },
};
if (process.argv[2] === '--list') console.log(Object.keys(uses).join('\n'));
else (async () => { const [, , name] = process.argv; process.on('exit', (c) => console.log('exit', c)); console.log(require('util').inspect(await uses[name](name === 'cmake' ? null : require(name)), { depth: 8, breakLength: 160 })); })();
