// Flags: --experimental-ffi
// The same as ids.js, but C changes the user, without the runtime knowing: first in a worker, then in the main thread. All threads follow.
// (Workers as processes do not: see "Where processes are still better" in docs/ARCHITECTURE.md.)
'use strict';
const fs = require('fs'), path = require('path'), { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { functions: C } = require('node:ffi').dlopen('libc.so.6', {
  setuid: { return: 'i32', arguments: ['u32'] }, setgid: { return: 'i32', arguments: ['u32'] }, seteuid: { return: 'i32', arguments: ['u32'] }, setgroups: { return: 'i32', arguments: ['u64', 'u64'] },
});
const owner = (file) => { const s = fs.statSync(file); return s.uid + ':' + s.gid; };
const ids = () => [process.getuid(), process.geteuid(), process.getgid(), process.getegid(), process.getgroups().join()].join(' ');
/** What this thread may do, and what it may do through others. */
async function able(dir, name) {
  const got = [ids()];
  for (const [i, write] of [fs.writeFileSync, fs.promises.writeFile].entries()) { const file = path.join(dir, name + i); await write(file, ''); got.push(owner(file)); }
  try { fs.readFileSync(path.join(dir, 'secret')); got.push('readable'); } catch (e) { got.push(e.code); }
  await fs.promises.readFile(path.join(dir, 'secret')).then(() => got.push('readable'), (e) => got.push(e.code));
  return got.join(' ');
}
if (!isMainThread) {
  let n = 0;
  parentPort.on('message', async (what) => {
    if (what === 'end') { parentPort.close(); return; }
    parentPort.postMessage(what === 'user' ? C.seteuid(1) : what === 'root' ? C.seteuid(0) : await able(workerData, `worker${n++}-`));
  });
  parentPort.postMessage('here');
  return;
}
const dir = process.argv[2];
const threads = () => [...new Set(fs.readdirSync('/proc/self/task').map((t) => fs.readFileSync(`/proc/self/task/${t}/status`, 'utf8').match(/^(Uid|Gid|Groups|CapEff):.*/gm).join(' ').replace(/\s+/g, ' ')))].join(' | ');
(async () => {
  fs.writeFileSync(path.join(dir, 'secret'), 'x', { mode: 0o600 });
  const worker = new Worker(__filename, { workerData: dir }), answer = () => new Promise((f) => worker.once('message', f)), ask = (what) => { worker.postMessage(what); return answer(); };
  await answer();
  console.log('at first', await able(dir, 'a'), '/', await ask('able'));
  console.log('the worker:', await ask('user'), threads());
  console.log(await able(dir, 'b'), '/', await ask('able'));
  console.log('and back:', await ask('root'), threads());
  console.log('the main thread:', C.setgroups(0n, 0n), C.setgid(3), C.setuid(1), threads());
  console.log(await able(dir, 'c'), '/', await ask('able'));
  console.log('no way back:', await ask('root'), C.setuid(0));
  worker.postMessage('end');
})();
