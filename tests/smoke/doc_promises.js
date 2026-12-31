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
const { DatabaseSync } = require('node:sqlite');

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

(async () => {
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
