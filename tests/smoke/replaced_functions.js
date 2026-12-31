'use strict';
// What the library does when a program has put something else in the place of its functions, as tests with stubs and fake timers do.
const fs = require('fs'), os = require('os'), path = require('path'), util = require('util'), timers = require('timers'), child_process = require('child_process'), http = require('http'), net = require('net');
const lines = [], now = (...a) => { lines.push(util.format(...a)); };
const writeSync = fs.writeSync, folder = fs.mkdtempSync(path.join(os.tmpdir(), 'replaced-')), file = path.join(folder, 'a');
/** Runs `f` while `object[key]` is `value`. */
async function during(object, key, value, f) {
  const before = Object.getOwnPropertyDescriptor(object, key);
  Object.defineProperty(object, key, { value, writable: true, configurable: true, enumerable: true });
  try { return await f(); } finally { if (before) Object.defineProperty(object, key, before); else delete object[key]; }
}
const turn = () => new Promise((resolve) => { setImmediate(resolve); });
const plain = (text) => String(text).replace(/node:\d+/, 'node:PID').replace(/Use `\S+/, 'Use `PROGRAM');

(async () => {
  // exec() runs what is in execFile
  const stub = (command, options, callback) => { now('execFile(%j, %s, %s)', command, Object.keys(options), typeof callback); callback?.(null, 'out', 'err'); return 'child'; };
  await during(child_process, 'execFile', stub, async () => {
    now(child_process.exec('a', (...a) => now('callback', a)));
    now(child_process.exec('b', { cwd: '/' }));
    now(await util.promisify(child_process.exec)('c'));
  });
  await during(child_process, 'spawn', () => now('spawn'), async () => now(await util.promisify(child_process.exec)('echo d')));

  // warnings are printed by the function that is in console.error when the first one comes
  let printed = (text) => now('error: %s', plain(text));
  await during(console, 'error', (text) => printed(text), async () => { process.emitWarning('one'); await turn(); });
  printed = (text) => now('still: %s', plain(text));
  process.emitWarning('two', { code: 'CODE', detail: 'details' });
  await turn();

  // times of the console
  const clock = Object.assign((since) => (since === undefined ? [5, 0] : [1, 234_567_891]), { bigint: () => 5n });
  await during(process, 'hrtime', clock, () => during(process.stdout, 'write', (text) => { now('time: %s', text.trim()); return true; }, () => { console.time('t'); console.timeLog('t', 'x'); console.timeEnd('t'); }));

  // servers and sockets have timers of their own
  const none = (name) => () => { now('%s is used', name); return { unref() {}, ref() {} }; };
  await during(timers, 'setInterval', none('setInterval'), () => during(timers, 'clearInterval', none('clearInterval'), async () => {
    const server = http.createServer();
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    await new Promise((resolve) => { server.close(resolve); });
    now('http server closed');
  }));
  await during(timers, 'setTimeout', none('setTimeout'), () => during(os, 'networkInterfaces', none('networkInterfaces'), async () => {
    const server = net.createServer((socket) => { socket.end(); });
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    const lookup = (host, options, callback) => callback(null, [{ address: '127.0.0.1', family: 4 }, { address: '::1', family: 6 }]);
    const { port } = server.address();
    for (const more of [{ host: 'a', lookup }, { host: 'localhost' }]) await new Promise((resolve) => { net.connect({ port, ...more }).resume().on('close', resolve); });
    server.close();
    now('connected');
  }));

  // files
  const seen = (name) => (...a) => { now('%s%j', name, a.map((v) => (typeof v === 'function' ? 'function' : v === file ? 'file' : v)).slice(0, 2)); if (typeof a.at(-1) === 'function') a.at(-1)(null); };
  await during(fs, 'writeFileSync', seen('writeFileSync'), () => fs.appendFileSync(file, 'x'));
  await during(fs, 'writeFile', seen('writeFile'), () => new Promise((resolve) => { fs.appendFile(file, 'x', resolve); }));
  await during(fs, 'access', seen('access'), () => new Promise((resolve) => { fs.exists(file, (there) => { now(there); resolve(); }); }));
  fs.writeFileSync(file, 'x', { mode: 0o400 });
  for (const p of [file, `${file}b`, 'a\0b', 1]) await new Promise((resolve) => { fs.exists(p, (there) => { now('exists', there); resolve(); }); });
  await during(path, 'join', () => 'wrong', async () => {
    fs.mkdirSync(path.resolve(folder, 'd/e'), { recursive: true });
    fs.cpSync(path.resolve(folder, 'd'), path.resolve(folder, 'f'), { recursive: true });
  });
  now(fs.readdirSync(folder, { recursive: true }).sort());
  fs.rmSync(folder, { recursive: true });
  writeSync(1, `${lines.join('\n')}\n`);
})();
