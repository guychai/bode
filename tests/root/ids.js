// A program that was started as root and gives up its rights: whoever works for it has to give them up too. The threads that read and write files, and workers.
// Prints what it sees; tools/roottest.sh compares that with Node. (The last lines are about workers that are running already.)
'use strict';
const fs = require('fs'), path = require('path'), { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const owner = (file) => { const s = fs.statSync(file); return s.uid + ':' + s.gid; };
if (!isMainThread) {
  parentPort.on('message', () => {
    const file = path.join(workerData, 'worker');
    fs.writeFileSync(file, '');
    let secret; try { fs.readFileSync(path.join(workerData, 'secret')); secret = 'readable'; } catch (e) { secret = e.code; }
    parentPort.postMessage([process.getuid(), process.getgid(), owner(file), secret]); parentPort.close();
  });
  parentPort.postMessage('here');
  return;
}
const dir = process.argv[2];
const say = (name, f) => { let r; try { r = f(); } catch (e) { r = e.code + ' ' + e.message; } console.log(name, r); };
const ids = () => [process.getuid(), process.geteuid(), process.getgid(), process.getegid(), process.getgroups().join()].join(' ');
// what the system says about each thread; they all have to say the same
const threads = () => [...new Set(fs.readdirSync('/proc/self/task').map((t) => fs.readFileSync(`/proc/self/task/${t}/status`, 'utf8').match(/^(Uid|Gid|Groups|CapEff):.*/gm).join(' ').replace(/\s+/g, ' ')))].join(' | ');
const many = (f) => Promise.all(Array.from({ length: 16 }, (_, i) => f(path.join(dir, String(i)))));
(async () => {
  fs.writeFileSync(path.join(dir, 'secret'), 'x', { mode: 0o600 });
  const worker = new Worker(__filename, { workerData: dir }), answers = [];
  await new Promise((f) => worker.once('message', f));
  await many(() => fs.promises.stat('/')); // so that the threads are there
  console.log(ids(), threads());
  say('setgroups', () => process.setgroups([5, 6])); say('seteuid', () => process.seteuid(1)); say('setegid refused', () => process.setegid(9)); console.log(ids(), threads());
  say('seteuid', () => process.seteuid(0)); say('initgroups', () => process.initgroups('daemon', 1)); console.log(ids(), threads());
  say('setegid', () => process.setegid(3)); say('setgid', () => process.setgid(3)); say('setgroups', () => process.setgroups([])); say('setuid', () => process.setuid('daemon')); console.log(ids(), threads());
  say('back', () => process.setuid(0)); say('back', () => process.seteuid(0)); say('back', () => process.setgid(0)); say('groups', () => process.setgroups([0])); say('name', () => process.setuid('no such user'));
  await many((f) => fs.promises.writeFile(f, 'x')); console.log('files of', [...new Set(await many(owner))].join());
  console.log('secret', (await many(() => fs.promises.readFile(path.join(dir, 'secret')).then(() => 'readable', (e) => e.code))).filter((x, i, a) => a.indexOf(x) === i).join());
  worker.on('message', (m) => answers.push(m)); worker.postMessage('go'); await new Promise((f) => worker.once('exit', f));
  console.log('worker', answers.join(' '));
})();
