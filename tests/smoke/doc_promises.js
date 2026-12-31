'use strict';
// Small things that Node's documentation shows or promises, each of which was different here.
const { spawnSync } = require('child_process');
require('v8').setFlagsFromString('--expose-gc');
const gc = require('vm').runInNewContext('gc');
const crypto = require('crypto');
const dgram = require('dgram');
const fs = require('fs');
const os = require('os');
const path = require('path');
const util = require('util');
const { BlockList } = require('net');
const { backup, DatabaseSync } = require('node:sqlite');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-promises-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const said = (f) => { try { return f(); } catch (e) { return `${e.name} ${e.code}: ${e.message}`; } };
/** The program with these arguments; without the frames and lines of the library, which are its own. */
function run(...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8' });
  const text = stderr.replaceAll(process.execPath, 'EXE').replaceAll(fs.realpathSync(dir), 'DIR').replace(/\(node:\d+\)/g, '(node:PID)').split('\n');
  return [status, stdout, text.filter((l) => /^EXE|^\S*Error|Continuing|WARNING|namespace/.test(l))];
}
fs.writeFileSync(path.join(dir, 'a.txt'), 'some text');
fs.writeFileSync(path.join(dir, 'one.env'), 'A=1');
fs.writeFileSync(path.join(dir, 'c.json'), '{"nowhere":{}}');

// a program that has nothing of node:stream but this
fs.writeFileSync(path.join(dir, 'iter.mjs'), "import { fromSync, toReadableSync } from 'node:stream/iter';\ntoReadableSync(fromSync('hello world')).pipe(process.stdout);\n");
console.log(run('--no-warnings', '--experimental-stream-iter', 'iter.mjs'));
// all the files that are missing, not only the first
console.log(run('--env-file=no.env', '--env-file=one.env', '--env-file-if-exists=maybe.env', '--env-file=nor.env', '-p', '1'));
console.log(run('--check', 'a.txt'));
console.log(run('--config-file=c.json', '-p', '1'));
for (const code of ["fs.readFileSync('a.txt')", "fs.writeFileSync('b.txt', '')", "fs.closeSync(fs.openSync('a.txt'))"]) console.log(run('--trace-sync-io', '-e', `setTimeout(() => ${code}, 1)`)[2].length > 0);

for (const f of ['isUtf8', 'isAscii']) console.log(said(() => require('buffer')[f](new DataView(new ArrayBuffer(1)))));
console.log(said(() => crypto.createPublicKey({ key: Buffer.alloc(3), format: 'raw-seed', asymmetricKeyType: 'ec', namedCurve: 'none' })));

const db = new DatabaseSync(':memory:', { limits: { length: 5 } });
console.log(db.limits, util.types.isProxy(db.limits));
db.limits.length = 1e9;
console.log(said(() => db.serialize('temp')));
db.exec('create temp table t(a)');
console.log(db.serialize('temp').length);
console.log(said(() => db.createTagStore('1')));

const list = new BlockList();
for (const address of ['1.1.1.1', '2.2.2.2', '1.1.1.1']) list.addAddress(address);
list.addAddresses(['3.3.3.3', '1.1.1.1']);
console.log(list.rules);
for (const code of ['new (require("worker_threads").Worker)("0", { eval: true })', 'net.createServer().listen(0)', 'process.stdout.write("")']) {
  const { status, stderr } = spawnSync(process.execPath, ['--process-timeout=1s', '-e', `setInterval(() => {}, 1e4); ${code}`], { encoding: 'utf8' });
  console.log(code, status, stderr.split('\n').filter((l) => l.startsWith('    ')).map((l) => l.replace(/\d+/g, 'N')));
}
{ // a pipe can be opened as a terminal, which then has no size
  const code = 'const w = new (require("tty").WriteStream)(1).on("error", (e) => console.error(e.code, e.syscall)); w.write("text"); w._refreshSize()';
  const { stdout, stderr } = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
  console.log(stdout, stderr);
}
{ // the script that a program with a snapshot is built from may fail
  fs.writeFileSync(path.join(dir, 'fails.js'), 'nowhere()');
  fs.writeFileSync(path.join(dir, 'sea.json'), JSON.stringify({ main: 'fails.js', output: 'program', useSnapshot: true }));
  console.log(run('--build-sea', 'sea.json'));
}
{ // an error of a worker is a copy, to whose stack nothing is added
  const { status, stderr } = spawnSync(process.execPath, ['-e', 'new (require("worker_threads").Worker)("null.x", { eval: true })'], { encoding: 'utf8' });
  console.log(status, /TypeError: Cannot read/.test(stderr), stderr.includes('Emitted'));
}

(async () => {
  // a copy of an empty database leaves the file of the database as it was
  const empty = path.join(dir, 'empty.db'), source = new DatabaseSync(empty);
  console.log(await backup(source, path.join(dir, 'copy.db')), fs.statSync(empty).size, fs.statSync(path.join(dir, 'copy.db')).size);
  source.close();
  // the limits of a database do not keep it
  const refs = [];
  for (let i = 0; i < 50; i++) { const one = new DatabaseSync(':memory:'); one.limits.column; refs.push(new WeakRef(one)); }
  for (let i = 0; i < 5; i++) { await new Promise(setImmediate); gc(); }
  console.log(refs.filter((r) => r.deref() !== undefined).length < 25);
  // what is written in one go is written, though the promise tells of the signal
  const file = path.join(dir, 'out.txt');
  for (const write of [
    (signal) => fs.promises.writeFile(file, 'as a promise', { signal }), (signal) => util.promisify(fs.writeFile)(file, 'with a callback', { signal }),
    (signal) => fs.promises.appendFile(file, ', and more', { signal }), (signal) => fs.promises.writeFile(file, new Uint8Array(2e6), { signal }),
  ]) {
    const controller = new AbortController(), done = write(controller.signal);
    controller.abort();
    console.log(await done.catch((e) => e.name), fs.readFileSync(file, 'latin1').slice(0, 40));
  }
  const socket = dgram.createSocket('udp6').on('error', () => {});
  // a number is no name of an interface
  socket.bind(0, '::1', () => { console.log(said(() => socket.setMulticastInterface('::%2147483647'))); socket.close(); });
})();
