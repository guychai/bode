// More addons with binaries: profilers, which ask V8 itself, Neon, databases, WebRTC. Otherwise as in ../addons.
const fs = require('fs'), os = require('os'), path = require('path');
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'addon-'));
const failed = async (f) => { try { await f(); return 'no error'; } catch (e) { return [e.name, e.code, String(e.message).split('\n')[0]]; } };
const later = (ms) => new Promise((r) => setTimeout(r, ms));
const shape = (o) => Object.keys(o).sort().map((k) => [k, typeof o[k]].join(':')).join(' ');
const busy = (ms) => { const t = Date.now(); let n = 0; while (Date.now() - t < ms) n += Math.sqrt(n + 1); return n; };
const uses = {
  async '@datadog/native-metrics'(m) { m.start(); busy(20); if (globalThis.gc) gc(); await later(20); const s = m.stats(); m.stop(); return [shape(s), shape(s.eventLoop), s.heap.spaces ? s.heap.spaces.map((x) => x.space_name) : '']; },
  async '@datadog/pprof'(m) {
    m.time.start({ durationMillis: 200, intervalMicros: 1000 }); (function worksHard() { busy(100); })(); const p = m.time.stop();
    m.heap.start(1 << 16, 32); const kept = Array.from({ length: 20000 }, (_, i) => ({ i, s: `x${i}` })); const h = m.heap.profile(); m.heap.stop();
    return [p.sampleType.length, p.stringTable.strings.includes('worksHard'), p.sample.length > 0, h.sampleType.length, kept.length, m.encodeSync(p).length > 100];
  },
  async '@napi-rs/keyring'({ Entry }) { const e = new Entry('service', 'user'); return failed(() => e.getPassword()).then((x) => Array.isArray(x) || x === 'no error'); },
  '@napi-rs/simple-git'({ Repository }) { const at = temp(), r = Repository.init(at); return [r.isEmpty(), r.isBare(), r.path().replace(at, 'AT'), r.workdir() !== null]; },
  '@node-rs/deno-lint'(m) { return [Object.keys(m).sort(), m.lint(path.join(__dirname, 'a.js'), Buffer.from('var a = 1; debugger;'))].map((x) => JSON.stringify(x).replaceAll(__dirname, 'AT')); },
  async '@parcel/source-map'({ default: SourceMap }) {
    const m = new SourceMap('/'); m.addIndexedMapping({ generated: { line: 1, column: 0 }, original: { line: 1, column: 4 }, source: '/a.js', name: 'x' }); m.setSourceContent('/a.js', 'let x');
    m.offsetLines(1, 2); const o = new SourceMap('/', m.toBuffer()); return [m.getMap(), await o.stringify({ format: 'string' }), o.findClosestMapping(3, 2)];
  },
  '@photostructure/sqlite'({ DatabaseSync }) {
    const d = new DatabaseSync(':memory:'); d.exec('create table t(a integer primary key, b, c)'); const s = d.prepare('insert into t(b, c) values (?, ?)');
    const r = [s.run('x', 1.5), s.run(null, new Uint8Array([1, 2])), s.run(10n, 'é')]; d.function('twice', (x) => `${x}${x}`);
    return [r, d.prepare('select *, twice(b) d from t').all(), [...d.prepare('select a from t').iterate()], (() => { try { d.exec('nope'); } catch (e) { return [e.name, e.code, e.message]; } })(), d.close()];
  },
  async '@roamhq/wrtc'({ RTCPeerConnection }) {
    const a = new RTCPeerConnection(), b = new RTCPeerConnection();
    a.onicecandidate = (e) => { if (e.candidate) b.addIceCandidate(e.candidate); }; b.onicecandidate = (e) => { if (e.candidate) a.addIceCandidate(e.candidate); };
    const c = a.createDataChannel('x'), got = new Promise((r) => { b.ondatachannel = ({ channel }) => { channel.onmessage = (e) => { channel.send(`got ${e.data}`); }; }; c.onopen = () => c.send('hi'); c.onmessage = (e) => r(e.data); });
    await a.setLocalDescription(await a.createOffer()); await b.setRemoteDescription(a.localDescription);
    await b.setLocalDescription(await b.createAnswer()); await a.setRemoteDescription(b.localDescription);
    const r = await Promise.race([got, later(5000)]); a.close(); b.close(); return [r, a.signalingState];
  },
  async '@sentry-internal/node-cpu-profiler'(m) {
    m.CpuProfilerBindings.startProfiling('p'); (function worksHard() { busy(100); })(); await later(5);
    const p = m.CpuProfilerBindings.stopProfiling('p', 0); return [p && shape(p), p && p.frames.some((f) => f.function === 'worksHard')];
  },
  async '@signalapp/libsignal-client'(m) {
    const k = m.PrivateKey.deserialize(Buffer.alloc(32, 7)), msg = Buffer.from('m'), sig = k.sign(msg), id = m.IdentityKeyPair.generate();
    return [Buffer.from(k.getPublicKey().serialize()).toString('hex'), k.getPublicKey().verify(msg, sig), id.serialize().length, Buffer.from(m.hkdf(16, msg, msg, msg)).toString('hex'), await failed(() => m.PrivateKey.deserialize(Buffer.alloc(3)))];
  },
  async '@swc/css'(m) { return [(await m.minify(Buffer.from('a { color: #ff0000; margin: 0px 0px }'))).code, m.minifySync(Buffer.from('b{}c{d:e}')).code, await failed(() => m.minify(Buffer.from('a { b')))]; },
  async '@swc/html'(m) { const s = Buffer.from('<!doctype html><html><body class=" a  b ">  <p>x</p> <!-- c --></body></html>'); return [(await m.minify(s, { collapseWhitespaces: 'all' })).code, m.minifySync(s, {}).code]; },
  async '@tursodatabase/database'({ connect }) { const d = await connect(':memory:'); await d.exec('create table t(a, b)'); const s = d.prepare('insert into t values (?, ?)'); await s.run(1, 'x'); await s.run(2.5, null); return [await d.prepare('select * from t order by a').all(), await failed(() => d.exec('nope'))]; },
  async 'ffi-rs'({ open, close, load, DataType }) {
    open({ library: 'c', path: '' }); const abs = load({ library: 'c', funcName: 'abs', retType: DataType.I32, paramsType: [DataType.I32], paramsValue: [-4] });
    const len = load({ library: 'c', funcName: 'strlen', retType: DataType.I32, paramsType: [DataType.String], paramsValue: ['héy'] }); close('c'); return [abs, len];
  },
  async leveldown(open) {
    const d = open(path.join(temp(), 'l')), p = (n, ...a) => new Promise((r, no) => d[n](...a, (e, ...v) => (e ? no(e) : r(v))));
    await p('open', { createIfMissing: true }); await p('put', 'a', '1'); await p('batch', [{ type: 'put', key: 'b', value: Buffer.from('2') }, { type: 'del', key: 'a' }]);
    const it = d.iterator({ keyAsBuffer: false }), r = [await new Promise((y) => it.next((...v) => y(v)))]; await new Promise((y) => it.end(y));
    const e = [await failed(() => p('get', 'a')), await p('get', 'b')]; await p('close'); return [r, e];
  },
  async 'node-datachannel'(m) {
    const a = new m.PeerConnection('a', { iceServers: [] }), b = new m.PeerConnection('b', { iceServers: [] });
    a.onLocalDescription((s, t) => b.setRemoteDescription(s, t)); b.onLocalDescription((s, t) => a.setRemoteDescription(s, t)); a.onLocalCandidate((c, i) => b.addRemoteCandidate(c, i)); b.onLocalCandidate((c, i) => a.addRemoteCandidate(c, i));
    let far; const got = new Promise((r) => { b.onDataChannel((d) => { far = d; d.onMessage((x) => d.sendMessage(`got ${x}`)); }); const c = a.createDataChannel('x'); c.onOpen(() => c.sendMessage('hi')); c.onMessage(r); });
    const r = await Promise.race([got, later(5000)]); a.close(); b.close(); m.cleanup(); return [r, far !== undefined];
  },
  // files through libuv, on threads of the pool
  async 'rocksdb-native'(RocksDB) {
    const at = path.join(temp(), 'r'), bytes = (s) => (s === null ? s : Buffer.from(s).toString());
    const open = async (more) => { const d = new RocksDB(at, more); await d.ready(); return d; };
    const d = await open(), w = d.write(), puts = Array.from({ length: 200 }, (_, i) => w.put(`k${String(i).padStart(3, '0')}`, `v${i}`)); await w.flush(); await Promise.all(puts); w.destroy();
    const get = async (d, k) => { const r = d.read(), p = r.get(k); r.flush(); const v = await p; r.destroy(); return bytes(v); };
    const some = []; for await (const { key, value } of d.iterator({ gte: 'k010', lt: 'k013' })) some.push([bytes(key), bytes(value)]);
    const one = [await get(d, 'k007'), await get(d, 'none')]; await d.flush(); await d.close(); const again = await open({ readOnly: true }), two = await get(again, 'k199'); await again.close();
    return [one, two, some, fs.existsSync(path.join(at, 'CURRENT'))];
  },
  async 'skia-canvas'({ Canvas }) { const c = new Canvas(20, 10), x = c.getContext('2d'); x.fillStyle = 'red'; x.fillRect(0, 0, 9, 9); const p = await c.toBuffer('png'); return [p.subarray(0, 8).toString('hex'), [...x.getImageData(4, 4, 1, 1).data], c.toBufferSync('raw').length]; },
  'sqlite-vec'(v) {
    const { DatabaseSync } = require('node:sqlite'), d = new DatabaseSync(':memory:', { allowExtension: true }); v.load(d);
    d.exec('create virtual table v using vec0(e float[2])'); const s = d.prepare('insert into v(rowid, e) values (?, ?)'); s.run(1n, new Uint8Array(new Float32Array([1, 2]).buffer)); s.run(2n, '[5, 6]');
    return [d.prepare("select rowid, distance from v where e match '[1, 1]' order by distance limit 2").all(), d.prepare('select vec_to_json(e) j from v').all()];
  },
  // datagrams and names of hosts through libuv
  async 'udx-native'(UDX) {
    const u = new UDX(), a = u.createSocket(), b = u.createSocket(), closed = (s) => new Promise((r) => s.on('close', r)); a.bind(0, '127.0.0.1'); b.bind(0, '127.0.0.1');
    const got = new Promise((r) => b.once('message', (m, from) => r([m.toString(), from.host, from.family, from.port === a.address().port]))); await a.send(Buffer.from('hello'), b.address().port, '127.0.0.1');
    const x = u.createStream(1), y = u.createStream(2), all = [], size = 3e6; x.connect(a, 2, b.address().port, '127.0.0.1'); y.connect(b, 1, a.address().port, '127.0.0.1');
    const crypto = require('crypto'), h = crypto.createHash('sha1'), sent = crypto.createHash('sha1'); let n = 0; y.on('data', (d) => { n += d.length; h.update(d); }).on('end', () => y.end()); x.resume();
    for (let i = 0; i < size; i += 1e5) { const d = Buffer.alloc(1e5, i / 1e5); sent.update(d); x.write(d); } x.end(); all.push(await got); await Promise.all([closed(x), closed(y)]);
    all.push(n, h.digest('hex') === sent.digest('hex'), await u.lookup('localhost', { family: 4 }), await failed(() => u.lookup('nobody.invalid'))); await Promise.all([a.close(), b.close()]); return all;
  },
  async 'utp-native'(utp) {
    const all = [], server = utp.createServer((s) => { s.on('error', () => {}); s.pipe(s); }); await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const s = utp.connect(server.address().port, 'localhost'); let n = 0; const end = new Promise((r) => s.on('data', (d) => { n += d.length; if (n === 500005) r(); }).on('error', (e) => { all.push(e.message); r(); })); s.write('hello'); s.write(Buffer.alloc(5e5, 'x')); await end; all.push(n, server.address().address);
    const over = new Promise((r) => s.on('close', r)); s.end(); await over; await new Promise((r) => server.close(r)); return all;
  },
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
