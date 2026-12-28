// A program that was started as root changes its user and groups while workers of all kinds are there: none may keep the rights of before when the call
// returns. Prints what each says about itself; tools/roottest.sh compares that with Node.
//   followers.js DIR
'use strict';
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process'), cluster = require('cluster');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
process.noDeprecation = true;
/** The system's word on this thread, and what it may do. */
function self(dir) {
  const lines = fs.readFileSync('/proc/thread-self/status', 'utf8').match(/^(Uid|Gid|Groups|CapPrm|CapEff):.*/gm).join(' ').replace(/\s+/g, ' ');
  let secret; try { fs.readFileSync(path.join(dir, 'secret')); secret = 'readable'; } catch (e) { secret = e.code; }
  return `${lines} secret ${secret} ${process.getuid()} ${process.geteuid()} ${process.getgid()} ${process.getegid()} ${process.getgroups()}`;
}
if (!cluster.isPrimary) { process.send(self(process.env.TEST_DIR)); process.disconnect(); return; }
if (!isMainThread) {
  const { dir, kind, turn } = workerData;
  if (kind === 'nested') { new Worker(__filename, { workerData: { dir, kind: 'busy', turn } }).on('message', (m) => parentPort.postMessage(m)).on('exit', () => parentPort.close()); return; }
  if (kind === 'nested busy') {
    // the one in between never gets back to its event loop
    const inner = new Worker(__filename, { workerData: { dir, kind: 'busy', turn, port: workerData.port }, transferList: [workerData.port] });
    inner.on('error', (e) => { throw e; });
  }
  if (kind === 'refused') {
    const say = (name, ...args) => { try { process[name](...args); return `${name} worked`; } catch (e) { return `${name} ${e.name} ${e.code} ${e.message}`; } };
    parentPort.postMessage([say('setuid', 0), say('seteuid', 0), say('setgid', 0), say('setegid', 0), say('setgroups', []), say('initgroups', 0, 0)].join('\n'));
    return;
  }
  const port = workerData.port && kind === 'busy' ? workerData.port : parentPort;
  if (kind === 'once') {
    // speaks once the calls have returned: before that it may have the old ids or the new ones
    while (Atomics.load(turn, 0) < workerData.after);
    port.postMessage(self(dir));
    return;
  }
  port.postMessage('here');
  // answers at each turn, straight from a loop
  for (let last = 0; last >= 0;) {
    const now = Atomics.load(turn, 0);
    if (now === last) continue;
    if (now < 0) break;
    last = now;
    if (kind === 'busy') { port.postMessage(self(dir)); Atomics.add(turn, 1, 1); Atomics.notify(turn, 1); }
  }
  if (port !== parentPort) port.close();
  return;
}
const [, , dir] = process.argv;
const once = (emitter, name) => new Promise((f) => emitter.once(name, f));
const turn = new Int32Array(new SharedArrayBuffer(8)), busy = [];
/** Lets the busy ones speak, with nothing in between that they could have caught up in. */
function next() {
  const count = Atomics.load(turn, 1);
  Atomics.add(turn, 0, 1);
  for (let n; (n = Atomics.load(turn, 1)) < count + busy.length;) if (Atomics.wait(turn, 1, n, 20000) === 'timed-out') throw new Error('no answer');
}
/** Processes that this one started and that are not as it is. */
function others() {
  const uids = (status) => /^Uid:.*$/m.exec(status)[0] + /^Gid:.*$/m.exec(status)[0] + /^Groups:.*$/m.exec(status)[0], own = uids(fs.readFileSync('/proc/self/status', 'utf8'));
  let n = 0;
  for (const pid of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    let status; try { status = fs.readFileSync(`/proc/${pid}/status`, 'utf8'); } catch { continue; }
    if (/^PPid:\t(\d+)$/m.exec(status)?.[1] === String(process.pid) && !/^State:\t[ZX]/m.test(status) && uids(status) !== own) n++;
  }
  return n;
}
async function stage(name, ...calls) {
  const after = Atomics.load(turn, 0) + 1, fresh = Array.from({ length: 3 }, () => new Worker(__filename, { workerData: { dir, kind: 'once', turn, after } })), said = fresh.map((w) => once(w, 'message')); // these are just starting
  const from = busy.map((b) => b.length);
  for (const [f, ...args] of calls) { try { process[f](...args); } catch (e) { console.log(f, e.code, e.message); } }
  const strays = others();
  next();
  console.log(`--- ${name}: ${self(dir)}, others ${strays}`);
  await Promise.all(busy.map(async (b, i) => { while (b.length === from[i]) await new Promise((f) => setTimeout(f, 5)); }));
  console.log('busy', busy.map((b) => b.at(-1)).join('\n     '));
  console.log('starting', (await Promise.all(said)).join('\n         '));
  console.log('new', await once(new Worker(__filename, { workerData: { dir, kind: 'once', turn, after } }), 'message'));
  console.log('hooks', (await import(`ids:${name.replace(/ /g, '-')}`)).default);
  const child = spawnSync(process.execPath, ['-e', `const fs = require('fs'); (${function(self, dir) { console.log(self(dir)); }})(${self.toString().replace("path.join(dir, 'secret')", "dir + '/secret'")}, ${JSON.stringify(dir)})`], { encoding: 'utf8' });
  console.log('child', child.error?.code, child.status, child.stdout.trim(), child.stderr);
  const member = cluster.fork({ TEST_DIR: dir });
  console.log('cluster', await once(member, 'message')); await once(member, 'exit');
}
(async () => {
  fs.writeFileSync(path.join(dir, 'secret'), 'x', { mode: 0o600 });
  const hooks = `import fs from 'fs'; import path from 'path'; ${self}
    export const resolve = (u, c, next) => (u.startsWith('ids:') ? { url: u, format: 'module', shortCircuit: true } : next(u, c));
    export const load = (u, c, next) => (u.startsWith('ids:') ? { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(self(${JSON.stringify(dir)})) } : next(u, c));`;
  require('module').register(`data:text/javascript,${encodeURIComponent(hooks)}`);
  const { port1, port2 } = new MessageChannel(), list = [];
  for (const [kind, extra] of [['busy'], ['nested'], ['nested busy', { port: port2 }]]) {
    const w = new Worker(__filename, { workerData: { dir, kind, turn, ...extra }, transferList: extra ? [port2] : [] }), answers = [], source = extra ? port1 : w;
    busy.push(answers); list.push(w);
    await new Promise((f) => source.once('message', f));
    source.on('message', (m) => answers.push(m));
  }
  console.log(await once(new Worker(__filename, { workerData: { dir, kind: 'refused', turn } }), 'message'));
  await stage('as root');
  await stage('groups', ['setgroups', [7, 5, 6]]);
  await stage('effective user', ['setegid', 2], ['seteuid', 1]);
  await stage('root again', ['seteuid', 0], ['initgroups', 'daemon', 1], ['setegid', 0]);
  await stage('many groups', ['setgroups', Array.from({ length: 3000 }, (_, i) => 100 + i)], ['setgroups', []]);
  await stage('daemon', ['setgid', 3], ['setuid', 'daemon']);
  await stage('no way back', ['setuid', 0], ['seteuid', 0], ['setgid', 0], ['setgroups', [0]]);
  // the directory is that of all threads, and nobody may look into this process any more
  const where = new Worker("const { parentPort } = require('worker_threads'); parentPort.on('message', () => { parentPort.postMessage(process.cwd()); parentPort.close(); }); parentPort.postMessage('here')", { eval: true });
  await once(where, 'message');
  process.chdir('/usr'); process.chdir('/usr/lib');
  where.postMessage('go');
  console.log('directory', await once(where, 'message'));
  Atomics.store(turn, 0, -1);
  await Promise.all(list.map((w) => once(w, 'exit')));
  port1.close();
  console.log('done');
})();
