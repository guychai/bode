#!/usr/bin/env node
// Real packages from npm whose native code is written against V8's C++ API or NAN: installs them in a folder of their
// own, builds each from source with node-gyp running in bode, and uses it.
//
//     node tools/addon_packages.mjs [--bin ./bode] [--dir FOLDER] [name ...]
//
// The folder is kept when it is given, so that a second run only uses what is there. It needs a compiler, and npm next
// to the node that runs this.
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const take = (name, preset) => { const i = args.indexOf(name); return i < 0 ? preset : args.splice(i, 2)[1]; };
const using = take('--use'), bin = path.resolve(take('--bin', './bode')), kept = take('--dir');
const wait = (f) => new Promise((ok, no) => { f((e, v) => (e ? no(e) : ok(v))); });
let r; // require() in the folder

/** Name of the package -> what to install, when that is not the newest one. */
const VERSIONS = { __proto__: null, bcrypt: 'bcrypt@3', farmhash: 'farmhash@3', snappy: 'snappy@6', 'node-pty': 'node-pty@0.10', 'utf-8-validate': 'utf-8-validate@4' };
/** Those made for node-pre-gyp: the name and folder of the library that they look for. */
const PLACES = { __proto__: null, bcrypt: ['bcrypt_lib', 'lib/binding'], 'murmurhash-native': ['murmurhash', 'lib/Release'] };

const USES = {
  async 'better-sqlite3'() {
    const D = r('better-sqlite3'); const db = new D(':memory:');
    db.exec('create table t(a integer primary key, b text, c blob, d real)');
    const ins = db.prepare('insert into t(b,c,d) values(?,?,?)');
    db.transaction(() => { for (let i = 0; i < 1000; i++) ins.run('row ' + i, Buffer.from([i & 255]), i / 2); })();
    assert.strictEqual(db.prepare('select count(*) n from t').get().n, 1000);
    assert.deepStrictEqual({ ...db.prepare('select a,b,d from t where a=?').get(7) }, { a: 7, b: 'row 6', d: 3 });
    db.function('twice', (x) => x * 2); assert.strictEqual(db.prepare('select twice(21) x').pluck().get(), 42);
    db.aggregate('mysum', { start: 0, step: (t, n) => t + n }); assert.strictEqual(db.prepare('select mysum(a) from t').pluck().get(), 500500);
    let n = 0; for (const row of db.prepare('select * from t').iterate()) n += row.a; assert.strictEqual(n, 500500);
    assert.throws(() => db.prepare('select nope from t'), (e) => e.code === 'SQLITE_ERROR' && e instanceof D.SqliteError);
    assert.throws(() => db.prepare('insert into t(a) values(1)').run(), { code: 'SQLITE_CONSTRAINT_PRIMARYKEY' });
    assert.strictEqual(db.prepare('select 9007199254740993 x').safeIntegers().get().x, 9007199254740993n);
    const f = path.join(os.tmpdir(), `bk${process.pid}.db`); await db.backup(f); const d2 = new D(f); assert.strictEqual(d2.prepare('select count(*) n from t').get().n, 1000); d2.close(); fs.unlinkSync(f);
    assert(db.serialize().length > 1000); db.close();
  },
  async bcrypt() {
    const b = r('bcrypt');
    const h = b.hashSync('secret', 4);
    assert(b.compareSync('secret', h));
    assert(!b.compareSync('x', h));
    const g = await b.hash('p', 5);
    assert(await b.compare('p', g));
    assert.strictEqual(b.getRounds(g), 5);
    await assert.rejects(b.hash());
  },
  async farmhash() {
    const f = r('farmhash');
    assert.strictEqual(String(f.fingerprint64('test')), '8581389452482819506');
    assert.strictEqual(f.hash64(Buffer.from('test')), f.hash64('test'));
  },
  async snappy() {
    const s = r('snappy');
    const t = 'hello '.repeat(1000);
    const c = await wait((k) => s.compress(t, k));
    assert(c.length < 1000);
    assert.strictEqual(await wait((k) => s.uncompress(c, { asBuffer: false }, k)), t);
    assert.strictEqual(s.uncompressSync(s.compressSync(Buffer.from(t))).toString(), t);
    assert(s.isValidCompressedSync(c));
  },
  async 'node-expat'() {
    const e = r('node-expat');
    const p = new e.Parser('UTF-8');
    const got = [];
    p.on('startElement', (n, a) => got.push([n, a]));
    p.on('endElement', (n) => got.push(n));
    p.on('text', (t) => got.push(t));
    p.write('<a x="1"><b>hi &amp; ho</b>');
    p.end('</a>');
    assert.deepStrictEqual(got[0], ['a', { x: '1' }]);
    assert.strictEqual(got.filter((x) => x === 'a').length, 1);
    assert(got.includes('hi '));
    const q = new e.Parser();
    assert.strictEqual(q.parse('<a></b>'), false);
    assert.match(q.getError(), /mismatched/);
  },
  async re2() {
    const R = r('re2');
    const x = new R('(\\w+)@(?<host>\\w+)', 'gu');
    assert.deepStrictEqual([...'a@b c@d'.matchAll(x)].map((m) => m[0]), ['a@b', 'c@d']);
    assert.strictEqual('a@b'.replace(x, '$2:$1'), 'b:a');
    assert.strictEqual(x.exec('é a@b').groups?.host, 'b');
    assert.strictEqual(x.replace('a@b c@d', (m, a, b) => b + a), 'ba dc');
    assert.throws(() => new R('(a)\\1'), SyntaxError);
    assert.deepStrictEqual(new R(',').split('a,b,c'), ['a', 'b', 'c']);
    assert.strictEqual(new R('b').test(Buffer.from('abc')), true);
  },
  async 'murmurhash-native'() {
    const m = r('murmurhash-native');
    assert.strictEqual(m.murmurHash('test'), 3127628307);
    assert.strictEqual(m.murmurHash128x64(Buffer.from('test'), 'hex').length, 32);
    const s = new (r('murmurhash-native/incremental').MurmurHash)();
    s.update('te');
    s.update('st');
    assert.strictEqual(s.digest('hex'), m.murmurHash(Buffer.from('test'), 'hex'));
    await wait((c) => m.murmurHash('abc', (e, v) => c(e, v)));
  },
  async 'node-pty'() {
    const p = r('node-pty').spawn('/bin/sh', ['-c', 'stty size; read x; echo got $x; exit 3'], { cols: 91, rows: 33 });
    let o = '';
    p.on('data', (d) => { o += d; });
    p.write('abc\r');
    const e = await new Promise((k) => p.on('exit', (code, sig) => setTimeout(() => k([code, sig]), 50)));
    assert.match(o, /33 91/);
    assert.match(o, /got abc/);
    assert.strictEqual(e[0], 3);
  },
  async 'unix-dgram'() {
    const u = r('unix-dgram');
    const f = path.join(os.tmpdir(), `dg${process.pid}`);
    await new Promise((ok) => { const s = u.createSocket('unix_dgram', (b) => { assert.strictEqual(b.toString(), 'hey'); s.close(); ok(); }); s.bind(f); const c = u.createSocket('unix_dgram'); c.send(Buffer.from('hey'), 0, 3, f, () => c.close()); });
    fs.unlinkSync(f);
  },
  async epoll() {
    const { Epoll } = r('epoll');
    const f = path.join(os.tmpdir(), `ff${process.pid}`);
    execFileSync('mkfifo', [f]);
    const fd = fs.openSync(f, 'r+');
    await new Promise((ok) => { const p = new Epoll((e, d, ev) => { assert.strictEqual(d, fd); assert(ev & Epoll.EPOLLIN); p.remove(fd).close(); ok(); }); p.add(fd, Epoll.EPOLLIN); fs.writeSync(fd, 'x'); });
    fs.closeSync(fd);
    fs.unlinkSync(f);
  },
  async 'event-loop-stats'() {
    const { sense } = r('event-loop-stats');
    sense();
    await new Promise((k) => setTimeout(k, 30));
    const s = sense();
    assert(s.num > 0 && s.max >= s.min);
  },
  async 'gc-stats'() {
    const g = r('gc-stats')();
    await new Promise((ok) => { g.on('stats', (s) => { assert(s.gctype > 0 && s.before.usedHeapSize > 0); ok(); }); gc(); });
  },
  async heapdump() {
    const f = path.join(os.tmpdir(), `h${process.pid}.heapsnapshot`);
    await wait((c) => r('heapdump').writeSnapshot(f, c));
    const s = JSON.parse(fs.readFileSync(f));
    assert(s.nodes.length > 1000);
    fs.unlinkSync(f);
    process.removeAllListeners('SIGUSR2');
  },
  async posix() {
    const p = r('posix');
    assert.strictEqual(p.getuid?.() ?? process.getuid(), process.getuid());
    assert.strictEqual(p.getpgid(0), p.getpgrp());
    assert(p.getrlimit('nofile').soft > 0);
    assert.throws(() => p.getpwnam('nobody-here-x'));
    assert.strictEqual(p.getpwnam('root').uid, 0);
  },
  async 'utf-8-validate'() {
    const v = r('utf-8-validate/build/Release/validation.node');
    assert.strictEqual(v(Buffer.from('aé€')), true);
    assert.strictEqual(v(Buffer.from([0xff, 0xfe])), false);
  },
  async 'segfault-handler'() {
    const s = r('segfault-handler');
    s.registerHandler(path.join(os.tmpdir(), 'crash.log'));
  },
};

async function use(name) {
  r = createRequire(path.join(using, 'index.js'));
  await USES[name]();
}

function build(dir, names) {
  fs.mkdirSync(dir, { recursive: true });
  const has = (n) => fs.existsSync(path.join(dir, 'node_modules', n));
  if (!names.every(has)) {
    // the newest NAN, as the ones that old packages ask for do not know Node 26
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ private: true, overrides: { nan: '2.30.0' } }));
    const done = spawnSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--legacy-peer-deps', ...Object.keys(USES).map((n) => VERSIONS[n] ?? n)], { cwd: dir, stdio: ['ignore', 'ignore', 'inherit'] });
    if (done.status !== 0) throw new Error('npm install failed');
  }
  const prefix = path.dirname(path.dirname(fs.realpathSync(process.execPath)));
  const gyp = path.join(prefix, 'lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js');
  for (const n of names) {
    const cwd = path.join(dir, 'node_modules', n), stamp = path.join(cwd, 'build/.built');
    if (fs.existsSync(stamp)) continue;
    const place = PLACES[n], extra = place ? [`--module_name=${place[0]}`, `--module_path=${path.join(cwd, place[1])}`] : [];
    const done = spawnSync(bin, [gyp, 'rebuild', `--nodedir=${prefix}`, ...extra], { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });
    if (done.status !== 0) { console.log(`not built: ${n}\n${done.stderr.split('\n').filter((l) => /error/i.test(l)).slice(0, 5).join('\n')}`); continue; }
    fs.writeFileSync(stamp, '');
  }
}

if (using) {
  await use(args[0]);
} else {
  const names = args.length > 0 ? args : Object.keys(USES), dir = path.resolve(kept ?? fs.mkdtempSync(path.join(os.tmpdir(), 'bode-packages-')));
  let passed = 0;
  try {
    build(dir, names);
    for (const n of names) {
      const { status, stderr } = spawnSync(bin, ['--expose-gc', import.meta.filename, '--use', dir, n], { encoding: 'utf8', timeout: 60000 });
      if (status === 0) passed++;
      console.log(status === 0 ? `ok ${n}` : `FAILED ${n}\n${stderr.split('\n').slice(0, 12).join('\n')}`);
    }
  } finally { if (kept === undefined) fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(`${passed} / ${names.length} packages work`);
  process.exitCode = passed === names.length ? 0 : 1;
}
