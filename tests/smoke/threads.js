'use strict';
// Workers as threads of the process (src/thread.blood): what threads could take from each other, and what is refused.
// Starts itself again with the switch on.
//
//   ./bode tests/smoke/threads.js
const { Worker, isMainThread, parentPort, workerData, threadId } = require('worker_threads');
const assert = require('assert');
const fs = require('fs');
const net = require('net');

/** What the threads do, by name. */
const inThread = {};
inThread.descriptors = () => {
  const { fd } = workerData, own = fs.openSync(__filename), code = (f) => { try { f(); return 'closed'; } catch (e) { return e.code; } };
  const warned = []; process.on('warning', (w) => warned.push(w.message));
  const closed = [code(() => fs.closeSync(fd)), code(() => fs.closeSync(own)), code(() => fs.closeSync(own))];
  fs.close(fd, (e) => {
    parentPort.postMessage({ closed: [...closed, e?.code], warned: warned.map((w) => /^File descriptor \d+ closed but not opened in unmanaged mode$/.test(w)) });
    const kept = fs.openSync(__filename);
    parentPort.postMessage({ kept });
    parentPort.once('message', () => process.exit());
  });
};
inThread.environment = () => {
  process.env.A = '2'; process.env.NEW = 'x'; delete process.env.GONE;
  parentPort.postMessage([process.env.A, process.env.GONE, process.env.KEEP, Object.keys(process.env).sort().join(), new Date(0).getHours(), Intl.DateTimeFormat().resolvedOptions().timeZone]);
};
inThread.refused = () => {
  const text = (f) => { try { f(); return 'no error'; } catch (e) { return `${e.code}: ${e.message}`; } };
  parentPort.postMessage([
    text(() => process.dlopen({ exports: {} }, workerData.addon)),
    text(() => { const ffi = require('node:ffi'); ffi.dlopen(null, {}); }),
    text(() => process.chdir('/')), text(() => process.umask(0)),
  ]);
};
inThread.process = () => {
  const title = process.title; process.title = 'other';
  // (on a busy machine 30 ms of work take longer than that)
  const a = process.threadCpuUsage(), all = process.cpuUsage(), from = Date.now();
  let b;
  do b = process.threadCpuUsage(a); while (b.user + b.system < 30000 && Date.now() - from < 10000);
  const whole = process.cpuUsage(all);
  parentPort.postMessage({ title, after: process.title, umask: process.umask(), pid: process.pid, cwd: process.cwd(), busy: b.user + b.system, whole: whole.user + whole.system });
};
inThread.exits = () => {
  const how = workerData.how;
  if (how === 'finally') { try { process.exit(3); } catch { parentPort.postMessage('caught'); } finally { parentPort.postMessage('finally'); } }
  if (how === 'callback') { [1, 2, 3].sort(() => process.exit(4)); parentPort.postMessage('went on'); }
  if (how === 'event') { process.on('exit', () => parentPort.postMessage('event')); process.exitCode = 9; }
  if (how === 'vm') { require('vm').runInNewContext('go()', { go: () => process.exit(6) }, { timeout: 5000 }); parentPort.postMessage('went on'); }
  if (how === 'memory') { const a = []; for (;;) a.push({ x: a.length, y: `s${a.length}` }); }
  if (how === 'loop') { parentPort.postMessage('go'); for (;;); }
  if (how === 'wait') { parentPort.postMessage('go'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); }
};
/** Module hooks run in a thread beside this one. It ends with this one, also in the middle of a loop. */
inThread.hooks = () => {
  // (the loop begins after the last request: one that comes while it runs is never answered)
  const source = `export async function resolve(s, c, next) { return s === 'made:up' ? { url: s, shortCircuit: true } : next(s, c); }
    export async function load(url) { if (${workerData.busy}) setImmediate(() => { for (;;); }); return { format: 'module', source: 'export default 42', shortCircuit: true }; }`;
  require('module').register(`data:text/javascript,${encodeURIComponent(source)}`);
  import('made:up').then((m) => { parentPort.postMessage(m.default); setTimeout(() => process.exit(2), 50); });
};
inThread.work = () => {
  const v = new Int32Array(workerData.shared);
  for (let i = 0; i < 20000; i++) Atomics.add(v, 0, 1);
  const files = []; for (let i = 0; i < 5; i++) files.push(fs.openSync(__filename));
  fs.promises.readFile(__filename).then(async (b) => {
    const c = require('crypto'), key = c.pbkdf2Sync('a', 'b', 100, 32, 'sha256').toString('hex').slice(0, 8);
    const n = require('zlib').gunzipSync(require('zlib').gzipSync(Buffer.alloc(100000, 'ab'))).length;
    for (const f of files) assert.strictEqual(fs.fstatSync(f).size, b.length);
    const inner = await new Promise((done) => new Worker('require("worker_threads").parentPort.postMessage(1 + 1)', { eval: true }).on('message', done));
    parentPort.postMessage([key, n, inner]);
  });
};

/** Runs a thread: what it sent, its errors and its exit code. */
const run = (what, data, options, act) => new Promise((done) => {
  const got = [], w = new Worker(__filename, { ...options, workerData: { what, ...data } });
  w.on('message', (x) => { got.push(x); act?.(w, x); }); w.on('error', (e) => got.push(e.code)); w.on('exit', (code) => done({ got, code }));
});
const open = () => fs.readdirSync('/proc/self/fd').length;

if (!isMainThread) { inThread[workerData?.what]?.(); return; }
if (process.env.KEEP !== 'main') {
  const r = require('child_process').spawnSync(process.execPath, ['--expose-gc', '--experimental-ffi', '--no-warnings', __filename], { env: { ...process.env, BODE_THREADS: 'log', KEEP: 'main', TZ: 'Asia/Tokyo' }, stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8' });
  process.stderr.write(r.stderr);
  // nobody but the program below closes what is not its own
  assert.doesNotMatch(r.stderr, /not this thread's to close/);
  process.exitCode = r.status ?? 1;
  return;
}

(async () => {
  assert.ok(process.env.BODE_THREADS);
  const first = new Worker('', { eval: true }); await new Promise((r) => first.on('exit', r));
  const before = open(), fd = fs.openSync(__filename);

  // a thread may close a descriptor of another one, but is warned; what it has left at the end is closed; and the thread pool, which is first needed
  // for a number that is free by then, is not hurt when that number has become its own
  let kept;
  const d = await run('descriptors', { fd }, {}, (w, x) => {
    if (x.kept === undefined) return;
    kept = x.kept;
    fs.fstatSync(kept);
    w.postMessage('end');
  });
  assert.deepStrictEqual(d.got[0], { closed: ['closed', 'closed', 'EBADF', 'EBADF'], warned: [true, true, true] });
  assert.throws(() => fs.fstatSync(kept), { code: 'EBADF' });
  assert.throws(() => fs.closeSync(fd), { code: 'EBADF' });

  // each has an environment of its own, but the time zone is that of the process
  const e = await run('environment', {}, { env: { A: '1', GONE: 'y', TZ: 'UTC' } });
  assert.deepStrictEqual(e.got, [['2', undefined, undefined, 'A,NEW,TZ', 9, 'Asia/Tokyo']]);
  assert.strictEqual(process.env.KEEP, 'main');
  assert.strictEqual(process.env.NEW, undefined);

  const { got: [no] } = await run('refused', { addon: `/lib/${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-linux-gnu/libm.so.6` });
  assert.match(no[0], /^ERR_DLOPEN_FAILED: Module did not self-register: '.*libm\.so\.6'\.$/); // as in the main thread
  assert.strictEqual(no[1], 'no error');
  assert.match(no[2], /^ERR_WORKER_UNSUPPORTED_OPERATION/);
  assert.match(no[3], /^ERR_WORKER_UNSUPPORTED_OPERATION/);

  const { got: [p] } = await run('process');
  assert.strictEqual(p.title, process.title); assert.strictEqual(p.after, 'other'); assert.notStrictEqual(process.title, 'other');
  assert.strictEqual(p.umask, process.umask()); assert.strictEqual(p.pid, process.pid); assert.strictEqual(p.cwd, process.cwd());
  assert.ok(p.busy >= 30000 && p.busy <= p.whole + 5000, `${p.busy} ${p.whole}`);

  // all ways out
  const stop = (w) => setTimeout(() => w.terminate(), 30);
  for (const [how, code, got, options, act] of [['finally', 3, []], ['callback', 4, []], ['event', 9, ['event']], ['vm', 6, []], ['memory', 1, ['ERR_WORKER_OUT_OF_MEMORY'], { resourceLimits: { maxOldGenerationSizeMb: 40 } }],
    ['loop', 1, ['go'], {}, stop], ['wait', 1, ['go'], {}, stop]]) assert.deepStrictEqual(await run('exits', { how }, options, act), { got, code }, how);

  for (const busy of [false, true]) assert.deepStrictEqual(await run('hooks', { busy }), { got: [42], code: 2 });

  // many at once, with files and a server of the main thread beside them
  const shared = new SharedArrayBuffer(8), files = Array.from({ length: 8 }, () => fs.openSync(__filename)), inos = files.map((f) => fs.fstatSync(f).ino);
  const server = net.createServer((c) => c.pipe(c)); await new Promise((r) => server.listen(0, r));
  for (let round = 0; round < 3; round++) {
    const all = await Promise.all(Array.from({ length: 5 }, () => run('work', { shared })));
    for (const { got, code } of all) { assert.strictEqual(code, 0); assert.strictEqual(got.length, 1); assert.deepStrictEqual(got[0].slice(1), [100000, 2]); assert.strictEqual(got[0][0], all[0].got[0][0]); }
    const c = net.connect(server.address().port); let n = 0;
    c.on('data', (x) => { n += x.length; if (n === 100000) c.end(); }); c.write(Buffer.alloc(100000, 1)); await new Promise((r) => c.on('close', r));
    assert.strictEqual(n, 100000);
    assert.ok(files.every((f, i) => fs.fstatSync(f).ino === inos[i]));
  }
  assert.strictEqual(new Int32Array(shared)[0], 15 * 20000);
  server.close(); for (const f of files) fs.closeSync(f);
  gc(); await new Promise((r) => setTimeout(r, 50));
  // (one more is that of `shared`, another waits for all others, once there are many)
  assert.ok(open() <= before + 2, `${open()} descriptors, ${before} before`);
  console.log(`threads ok, ${threadId}`);
})();
