// What each addon is used for, in the main thread, or in two workers at once. All of them come with binaries.
const fs = require('fs'), os = require('os'), path = require('path');
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'addon-'));
const failed = async (f) => { try { await f(); return 'no error'; } catch (e) { return [e.name, e.code, e.message.split('\n')[0]]; } };
const uses = {
  '@ast-grep/napi'({ js }) { const r = js.parse('console.log(a); f(b)').root(); return [r.find('console.log($A)').getMatch('A').text(), r.findAll('$F($B)').map((n) => n.range())]; },
  async '@duckdb/node-api'({ DuckDBInstance }) {
    const c = await (await DuckDBInstance.create(':memory:')).connect();
    await c.run('create table t as select range a, range * 1.5 b, \'x\' || range c, date \'2020-01-01\' + range::int d from range(5000)');
    const r = await c.runAndReadAll('select sum(a), max(b), min(c), max(d), list(a order by a) filter (a < 3) from t');
    return [r.columnNames(), r.getRowsJson(), await failed(() => c.run('select nope'))];
  },
  async '@libsql/client'({ createClient }) {
    const c = createClient({ url: `file:${path.join(temp(), 'a.db')}` });
    await c.batch(['create table t(a integer primary key, b text)', { sql: 'insert into t(b) values (?), (?)', args: ['x', 'y'] }], 'write');
    const r = await c.execute('select * from t');
    return [r.columns, r.rows.map((x) => ({ ...x })), await failed(() => c.execute('nope'))];
  },
  async '@napi-rs/image'(m) { const t = m.Transformer.fromRgbaPixels(new Uint8Array(400).fill(200), 10, 10); const p = await t.png(); return [p.length, await new m.Transformer(p).metadata()]; },
  async '@node-rs/argon2'(m) { return [await m.verify(await m.hash('p'), 'p'), m.verifySync(m.hashSync('p'), 'q'), await failed(() => m.verify('nope', 'q'))]; },
  async '@node-rs/bcrypt'(m) { return [await m.compare('p', await m.hash('p', { cost: 4 })), m.compareSync('q', m.hashSync('p', { cost: 4 }))]; },
  '@node-rs/crc32': (m) => [m.crc32('hello'), m.crc32c(Buffer.from('hello'))],
  '@node-rs/jieba'(m) { const j = new m.Jieba(); return j.cut('我们中出了一个叛徒', true); },
  '@node-rs/xxhash'(m) { const h = new m.xxh3.Xxh3(1n); h.update('abc'); return [m.xxh32('abc'), m.xxh64('abc'), m.xxh3.xxh128('abc'), h.digest()]; },
  '@resvg/resvg-js'({ Resvg }) { const r = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="9" height="9" fill="red"/></svg>').render(); return [r.width, r.height, r.pixels.length, [...r.pixels.subarray(0, 4)]]; },
  async '@rspack/core'(m) {
    const at = temp(); fs.writeFileSync(path.join(at, 'a.js'), 'import {b} from "./b"; import t from "./t.txt"; console.log(b, t)'); fs.writeFileSync(path.join(at, 'b.js'), 'export const b = 1, c = 2'); fs.writeFileSync(path.join(at, 't.txt'), 'hey');
    fs.writeFileSync(path.join(at, 'loader.js'), 'module.exports = function (s) { const done = this.async(); setTimeout(() => done(null, `export default ${JSON.stringify(s + "!")}`), 5); }');
    const hooks = [];
    const c = m.rspack({ context: at, mode: 'production', entry: './a.js', output: { path: path.join(at, 'dist') }, module: { rules: [{ test: /txt$/, use: path.join(at, 'loader.js') }] },
      plugins: [{ apply(c) { c.hooks.compilation.tap('x', (n) => { hooks.push('compilation'); n.hooks.processAssets.tap('x', (a) => { hooks.push(Object.keys(a)); }); }); c.hooks.emit.tapPromise('x', async () => { hooks.push('emit'); }); } }] });
    const stats = await new Promise((r, no) => c.run((e, s) => (e ? no(e) : r(s))));
    await new Promise((r) => c.close(r));
    return [stats.toJson({ all: false, errors: true, assets: true }).assets.map((a) => [a.name, a.size]), stats.hasErrors(), hooks, fs.readFileSync(path.join(at, 'dist/main.js'), 'utf8')];
  },
  async '@serialport/bindings-cpp'({ autoDetect }) { const b = autoDetect(); return [await failed(() => b.open({ path: '/dev/nope', baudRate: 9600 })), Array.isArray(await b.list().catch(() => []))]; },
  async '@swc/core'(m) {
    const code = 'class A<T> { #x = 1; @dec m(a?: T) { return a ?? this.#x; } } export default <A/>;';
    const o = { jsc: { parser: { syntax: 'typescript', tsx: true, decorators: true }, target: 'es2017', transform: { react: { runtime: 'automatic' } } }, sourceMaps: true };
    return [(await m.transform(code, o)).code, m.transformSync('let a = 1', {}).code, (await m.minify('function f(long){return long+1}', { compress: true, mangle: true })).code, (await m.parse('let a')).body[0].type, await failed(() => m.transform('let let = 1', o))];
  },
  '@tailwindcss/oxide'({ Scanner }) { const s = new Scanner({}); return s.scanFiles([{ content: '<div class="p-4 hover:flex md:[color:red]">', extension: 'html' }]).sort(); },
  async koffi(k) {
    const c = k.load(null), P = k.struct('P', { x: 'int', y: 'double' }), Cmp = k.proto('int Cmp(const void *a, const void *b)');
    const sort = c.func('void qsort(_Inout_ int *a, size_t n, size_t s, Cmp *f)'), a = [3, 1, 2];
    sort(a, 3, 4, (x, y) => k.decode(x, 'int') - k.decode(y, 'int'));
    const abs = c.func('int abs(int)');
    return [a, abs(-4), c.func('size_t strlen(const char *)')('héy'), k.sizeof(P), await new Promise((r) => abs.async(-7, (e, v) => r(v))), c.func('int snprintf(_Out_ char *b, size_t n, const char *f, ...)').name !== undefined, void Cmp];
  },
  async 'lz4-napi'(m) { const c = await m.compress(Buffer.from('ab'.repeat(1000))); return [c.length, (await m.uncompress(c)).length, await failed(() => m.uncompress(Buffer.from('zz')))]; },
  msgpackr(m) { const p = new m.Packr({ structures: [] }), big = Array.from({ length: 300 }, (_, i) => ({ name: `näme ${i}`, i, at: new Date(i) })); return [require('msgpackr-extract') !== undefined, p.unpack(p.pack(big)).slice(298), m.isNativeAccelerationEnabled]; },
  'oxc-parser'(m) { const r = m.parseSync('a.tsx', 'const a: number = <b/>; let let', { sourceType: 'module' }); return [r.program.body.length, r.errors.map((e) => e.message)]; },
  async 'oxc-resolver'(m) { const r = new m.ResolverFactory({ extensions: ['.js'], conditionNames: ['node', 'require'] }); return [path.relative(__dirname, r.sync(__dirname, 'msgpackr').path), (await r.async(__dirname, './nope')).error]; },
  'oxc-transform': (m) => m.transformSync('a.ts', 'enum A { B } let x: A = A.B; export { x }', {}).code,
  async rolldown(m) {
    const at = temp(); fs.writeFileSync(path.join(at, 'a.js'), 'import {b} from "./b.js"; import v from "virtual:v"; console.log(b, v)'); fs.writeFileSync(path.join(at, 'b.js'), 'export const b = 1, c = 2');
    const b = await m.rolldown({ input: path.join(at, 'a.js'), plugins: [{ name: 'v', resolveId: (id) => (id.startsWith('virtual:') ? `\0${id}` : null), async load(id) { if (id[0] === '\0') return 'export default "v"'; }, transform: (c) => c.replace('b = 1', 'b = 10') }] });
    const { output } = await b.generate({ format: 'cjs' });
    await b.close();
    return [output[0].code.replaceAll(at, 'AT'), (await failed(() => m.rolldown({ input: '/nope.js' }).then((x) => x.generate({}))))[2]];
  },
  async 'sodium-native'(s) {
    const pk = Buffer.alloc(s.crypto_sign_PUBLICKEYBYTES), sk = s.sodium_malloc(s.crypto_sign_SECRETKEYBYTES), sig = Buffer.alloc(s.crypto_sign_BYTES), m = Buffer.from('m');
    s.crypto_sign_seed_keypair(pk, sk, Buffer.alloc(32, 1)); s.crypto_sign_detached(sig, m, sk);
    const h = Buffer.alloc(32); s.crypto_generichash(h, m); const p = Buffer.alloc(s.crypto_pwhash_STRBYTES);
    await new Promise((r, no) => s.crypto_pwhash_str_async(p, m, s.crypto_pwhash_OPSLIMIT_MIN, s.crypto_pwhash_MEMLIMIT_MIN, (e) => (e ? no(e) : r())));
    return [pk.toString('hex'), sig.toString('hex'), s.crypto_sign_verify_detached(sig, m, pk), h.toString('hex'), s.crypto_pwhash_str_verify(p, m), sk.secure, await failed(() => s.crypto_generichash(1, 2))];
  },
  'tree-sitter'(Parser) {
    const p = new Parser(); p.setLanguage(require('tree-sitter-javascript'));
    const t = p.parse('function f(a) { return a + 1 }'), q = new Parser.Query(require('tree-sitter-javascript'), '(identifier) @id');
    return [t.rootNode.toString(), q.captures(t.rootNode).map((c) => [c.name, c.node.text, c.node.startPosition]), t.rootNode.descendantsOfType('number').length];
  },
  async 'unrs-resolver'(m) { return path.relative(__dirname, new m.ResolverFactory({ mainFields: ['main'] }).sync(__dirname, 'msgpackr').path); },
  async usb(m) { return [Object.keys(m).sort(), (await m.webusb.getDevices()).length]; },
};
const show = async (name) => { try { return require('util').inspect(await uses[name](require(name)), { depth: 8, breakLength: 160 }); } catch (e) { return `THROWN ${e.stack.split('\n').slice(0, 6).join('\n')}`; } };
if (!isMainThread) show(workerData).then((t) => parentPort.postMessage(t));
else if (process.argv[2] === '--list') console.log(Object.keys(uses).join('\n'));
else (async () => {
  const [, , name, how] = process.argv;
  if (how !== 'threads') { console.log(await show(name)); process.on('exit', (c) => console.log('exit', c)); return; }
  const one = () => new Promise((r) => { let t = 'nothing'; new Worker(__filename, { workerData: name }).on('message', (m) => { t = m; }).on('error', (e) => { t = `error ${e.message}`; }).on('exit', (c) => r(`${t}\nworker ${c}`)); });
  const all = await Promise.all([one(), one()]), late = await one();
  console.log(all[0], all[1] === all[0] ? 'both' : all[1], late === all[0] ? 'late' : late);
})();
