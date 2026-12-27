'use strict';
// Every worker thread has to see what is its own, however its process came about: the first one, those forked later from a
// process kept ready, and those with other options, variables or directories. Runs in Node too.
//
//   ./bode tests/smoke/worker_state.js
const { Worker, isMainThread, parentPort, workerData, threadId, threadName, resourceLimits, getEnvironmentData, setEnvironmentData } = require('worker_threads');
const assert = require('assert');
const os = require('os');

if (workerData?.kind === 'state' && !isMainThread) {
  const { AsyncLocalStorage, executionAsyncId } = require('async_hooks');
  const crypto = require('crypto');
  parentPort.postMessage({
    isMainThread, threadId, threadName, workerData, resourceLimits, port: parentPort !== null, data: getEnvironmentData('key'), again: require('worker_threads').threadId,
    execArgv: process.execArgv, argv: process.argv.slice(1), env: { ...process.env }, limit: Error.stackTraceLimit, warnings: process.noDeprecation === true,
    cwd: process.cwd(), umask: process.umask(), pid: process.pid, ppid: process.ppid, title: process.title, inspector: require('inspector').url() === undefined,
    random: [Math.random(), Math.random(), crypto.randomUUID(), crypto.randomBytes(16).toString('hex'), crypto.webcrypto.getRandomValues(new Uint32Array(4)).join(), crypto.randomInt(2 ** 40)],
    key: crypto.generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x,
    origin: performance.timeOrigin, now: performance.now(), up: process.uptime(), date: Date.now(),
    store: new AsyncLocalStorage().getStore() === undefined, active: process.getActiveResourcesInfo().filter((x) => x !== 'MessagePort'), inside: executionAsyncId() >= 0,
    signals: ['SIGINT', 'SIGTERM'].map((e) => process.listenerCount(e)), children: process.moduleLoadList.length > 0, main: require.main === module,
  });
  return;
}
let count = 0;
if (!isMainThread) { // a thread that starts threads of its own
  const { port, ...rest } = workerData;
  setEnvironmentData('key', 'inner');
  ask({ ...rest, name: 'inner' }).then((s) => port.postMessage(s));
  return;
}

function ask({ name = '', data = null, ...options } = {}) {
  return new Promise((resolve, reject) => {
    const w = new Worker(__filename, { ...options, name: name || undefined, workerData: { kind: 'state', data, n: ++count } }), before = Date.now(), { threadId: id } = w;
    let got;
    w.on('message', (m) => { got = { ...m, expected: { id, n: count, before } }; }).on('error', reject);
    w.on('exit', () => (got ? resolve(got) : reject(new Error('no answer'))));
  });
}
const seen = new Set();
/** What holds for each. */
function check(s, { name = 'WorkerThread', data = null, env = process.env, execArgv = process.execArgv, value = 'a', argv = [], cwd = process.cwd(), umask = process.umask() } = {}) {
  assert.strictEqual(s.isMainThread, false);
  assert.strictEqual(s.threadId, s.expected.id);
  assert.strictEqual(s.again, s.threadId);
  if (name !== 'WorkerThread') assert.strictEqual(s.threadName, name);
  assert.strictEqual(s.workerData.data, data);
  assert.deepStrictEqual([s.port, s.data, s.inspector, s.store, s.active, s.inside, s.main, s.children], [true, value, true, true, [], true, true, true]);
  assert.deepStrictEqual(s.execArgv, execArgv);
  assert.deepStrictEqual(s.argv, [__filename, ...argv]);
  assert.deepStrictEqual(s.env, { ...env });
  assert.deepStrictEqual([s.cwd, s.umask, s.pid, s.ppid, s.title], [cwd, umask, process.pid, process.ppid, process.title]);
  for (const r of [...s.random, s.key, s.threadId]) { assert.ok(!seen.has(r), `${r} twice`); seen.add(r); }
  // the clock of the program, as in Node
  assert.ok(Math.abs(s.origin - performance.timeOrigin) < 2, `origin ${s.origin - performance.timeOrigin} ms off`);
  assert.ok(Math.abs(s.up - s.now / 1000) < 1, 'uptime');
  assert.ok(Math.abs(s.origin + s.now - s.date) < 50, 'clock');
  assert.deepStrictEqual(s.signals, [0, 0]);
}

(async () => {
  setEnvironmentData('key', 'a');
  for (let i = 0; i < 4; i++) check(await ask());
  for (const s of await Promise.all(Array.from({ length: 6 }, () => ask()))) check(s);
  // data
  check(await ask({ data: 'mine', name: 'named' }), { data: 'mine', name: 'named' });
  setEnvironmentData('key', 'b');
  check(await ask(), { value: 'b' });
  setEnvironmentData('key', 'a');
  // options: its own, those of the program again, and those of NODE_OPTIONS in its environment
  for (let i = 0; i < 2; i++) {
    const s = await ask({ execArgv: ['--conditions=mine', '--no-deprecation'], argv: ['x', 'y'] });
    check(s, { execArgv: ['--conditions=mine', '--no-deprecation'], argv: ['x', 'y'] });
    assert.strictEqual(s.warnings, true);
    check(await ask());
  }
  const usual = (await ask()).limit;
  assert.strictEqual(usual, Error.stackTraceLimit);
  // variables
  for (const TZ of ['Asia/Tokyo', 'America/New_York']) {
    const env = { ...process.env, TZ, ONLY: TZ };
    check(await ask({ env }), { env });
  }
  process.env.LATER = 'yes';
  check(await ask());
  delete process.env.LATER;
  check(await ask());
  assert.strictEqual((await ask({ env: { NODE_OPTIONS: '--no-deprecation' } })).env.NODE_OPTIONS, '--no-deprecation');
  // limits
  const limited = await ask({ resourceLimits: { maxOldGenerationSizeMb: 64, stackSizeMb: 2 } });
  assert.deepStrictEqual([limited.resourceLimits.maxOldGenerationSizeMb, limited.resourceLimits.stackSizeMb], [64, 2]);
  assert.notStrictEqual((await ask()).resourceLimits.maxOldGenerationSizeMb, 64);
  // directory, umask, title
  const home = process.cwd(), mask = process.umask(0o27), { title } = process;
  process.chdir(os.tmpdir());
  process.title = 'worker state';
  for (let i = 0; i < 2; i++) check(await ask());
  process.chdir(home);
  process.umask(mask);
  process.title = title;
  check(await ask());
  // threads of threads, to a depth of 1 each and no further
  for (let i = 0; i < 2; i++) {
    const { port1, port2 } = new MessageChannel();
    const answer = new Promise((resolve) => port1.once('message', resolve));
    const w = new Worker(__filename, { workerData: { port: port2 }, transferList: [port2] });
    const s = await answer;
    port1.close();
    assert.notStrictEqual(s.threadId, w.threadId);
    s.workerData.data = null;
    check(s, { name: 'inner', value: 'inner' });
    await new Promise((resolve) => w.once('exit', resolve));
  }
  console.log('ok');
})();
