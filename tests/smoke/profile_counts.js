// A profile has about as many samples as the thread was busy for milliseconds, in the main thread and in workers: also if it waits thousands of times a second,
// and also if a single call of a native function takes long. Compared is with the processor time of the thread, as a fixed number would say more of the machine.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { Session } = require('inspector');
const { Worker, isMainThread, parentPort, threadId } = require('worker_threads'), { spawnSync } = require('child_process'), { pbkdf2Sync } = require('crypto');

const BUSY = 60, TALK = 400;
const spin = () => { for (const end = process.threadCpuUsage().user + BUSY * 1000; process.threadCpuUsage().user < end;); };
const hash = () => { let n = 20000; for (;;) { const from = process.threadCpuUsage().user; pbkdf2Sync('a', 'b', n, 64, 'sha512'); if (process.threadCpuUsage().user - from > BUSY * 1000) return; n *= 2; } };
/** The samples of a .cpuprofile in which something ran. */
const busy = ({ nodes, samples }) => { const idle = new Set(nodes.filter((n) => n.callFrame.functionName === '(idle)').map((n) => n.id)); return samples.filter((id) => !idle.has(id)).length; };

/** Two threads send each other messages, and then each does something long. */
function work(port, session, done) {
  const end = Date.now() + TALK, from = process.threadCpuUsage().user;
  const finish = () => {
    spin();
    hash();
    const user = (process.threadCpuUsage().user - from) / 1000;
    if (session) session.post('Profiler.stop', (e, r) => done({ threadId, user, count: busy(r.profile) })); else done({ threadId, user });
  };
  port.on('message', function turn(m) {
    if (m === 'end' || Date.now() > end) { port.off('message', turn); if (m !== 'end') port.postMessage('end'); setTimeout(finish, 100); return; }
    port.postMessage(1);
  });
}
function profiled() {
  const session = new Session();
  session.connect();
  session.post('Profiler.enable');
  session.post('Profiler.setSamplingInterval', { interval: 1000 });
  session.post('Profiler.start');
  return session;
}
const say = (o) => fs.writeSync(1, `${JSON.stringify(o)}\n`);

if (!isMainThread) {
  work(parentPort, process.argv[2] === 'session' ? profiled() : undefined, (o) => { say(o); parentPort.close(); });
} else if (process.argv[2]) {
  const w = new Worker(__filename, { argv: [process.argv[2]] });
  work(w, process.argv[2] === 'session' ? profiled() : undefined, say);
  w.postMessage(1);
} else {
  for (const [kind, ...flags] of [['session'], ['--prof', '--prof'], ['--cpu-prof', '--cpu-prof', '--cpu-prof-interval', '1000']]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-counts-'));
    const { stdout, stderr, status } = spawnSync(process.execPath, [...flags, __filename, kind], { cwd: dir, encoding: 'utf8' });
    assert.strictEqual(status, 0, stderr);
    const threads = stdout.trim().split('\n').map((l) => JSON.parse(l)).sort((a, b) => a.threadId - b.threadId), files = fs.readdirSync(dir), read = (f) => fs.readFileSync(path.join(dir, f), 'latin1');
    if (kind === '--prof') {
      // (nothing in a log tells whose it is, and both threads do the same: the lower number counts for both)
      const counts = files.map((f) => read(f).split('\n').filter((l) => l.startsWith('tick,')).length);
      assert.strictEqual(counts.length, 2);
      for (const t of threads) t.count = Math.min(...counts);
    } else if (kind === '--cpu-prof') {
      for (const f of files) threads.find((t) => t.threadId === Number(f.split('.')[4])).count = busy(JSON.parse(read(f)));
    }
    for (const { threadId, user, count } of threads) console.log(kind, threadId === 0 ? 'main thread' : 'worker', count >= user * 0.6 ? 'about as many samples as milliseconds' : `${count} samples in ${user} ms`);
    fs.rmSync(dir, { recursive: true });
  }
}
