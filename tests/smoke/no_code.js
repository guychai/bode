'use strict';
// No memory of the process can be written to and run, and with --jitless there is none at all that bode has made to be run, in workers neither.
// Without it a loop that runs only once does get machine code.
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { Worker, isMainThread } = require('node:worker_threads');
const { spawnSync } = require('node:child_process');

const jitless = process.execArgv.includes('--jitless') || process.env.NODE_OPTIONS === '--jitless';
if (process.argv[2] === 'once') {
  (function loopsOnce(n) { let s = 0; for (let i = 0; i < n; i++) s = (s + i) & 0xFFFF; return s; })(3e6);
  if (isMainThread) { fs.writeSync(2, '\nworker\n'); new Worker(__filename, { argv: ['once'] }); }
} else if (process.argv[2] === 'child') {
  const f = (n) => { let s = 0; for (let i = 0; i < n; i++) s += /^a+b$/.test(i % 2 ? 'aab' : 'b') ? i : 1; return s; };
  for (let i = 0; i < 300; i++) f(100);
  // ciphers, large numbers and WebAssembly have memory for code of their own
  crypto.createHash('sha256').update('x'.repeat(1e5)).digest();
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.alloc(32), Buffer.alloc(12));
  cipher.update(Buffer.alloc(1e5));
  cipher.final();
  crypto.sign('sha256', Buffer.from('a'), crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey);
  if (!jitless) {
    // f(a, b) = a + b
    const bytes = [0, 97, 115, 109, 1, 0, 0, 0, 1, 7, 1, 96, 2, 127, 127, 1, 127, 3, 2, 1, 0, 7, 5, 1, 1, 102, 0, 0, 10, 9, 1, 7, 0, 32, 0, 32, 1, 106, 11];
    const add = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(bytes))).exports.f;
    let s = 0;
    for (let i = 0; i < 20000; i++) s = add(s, 1);
    assert.strictEqual(s, 20000);
  }
  // (of files: the program and its libraries. The system has a page of its own)
  const made = fs.readFileSync('/proc/self/maps', 'utf8').split('\n').filter((l) => /^\S+ \S\S[x]/.test(l) && !/ \/(?!memfd)| \[v/.test(l));
  assert.deepStrictEqual(made.filter((l) => / .wx/.test(l)), []);
  if (jitless) assert.deepStrictEqual(made, []);
  // code in a file in memory cannot be made writable later (Linux 5.1 and newer: "mw" is missing among the flags)
  if (made.some((l) => l.includes('memfd'))) {
    let at = '';
    for (const l of fs.readFileSync('/proc/self/smaps', 'utf8').split('\n')) {
      if (/^[0-9a-f]+-/.test(l)) at = l;
      else if (l.startsWith('VmFlags') && /^\S+ \S\Sx.*memfd/.test(at)) assert(!/ mw /.test(l), `${at}\n${l}`);
    }
  }
  if (isMainThread) new Worker(__filename, { argv: ['child'] });
  else console.log('done');
} else {
  const BODE_JIT = `${process.env.BODE_JIT ?? 'x'},log`;
  const told = spawnSync(process.execPath, [__filename, 'once'], { env: { ...process.env, BODE_JIT }, encoding: 'utf8' }).stderr;
  // (one piece in each thread, the loop itself. With BODE_JIT=always the function has code from its beginning on, and more for its ways)
  const pieces = told.split('\nworker\n').map((part) => part.match(/^jit: loopsOnce#\d+ at/mg)?.length ?? 0);
  // (with BODE_JIT=off there is no machine code to look for)
  if (!/\boff\b/.test(BODE_JIT)) assert(pieces.length === 2 && pieces.every((n) => /\balways\b/.test(BODE_JIT) ? n >= 1 : n === 1), `${pieces}\n${told.slice(0, 2000)}`);
  for (const [args, options] of [[[], ''], [['--jitless'], ''], [[], '--jitless']]) {
    const r = spawnSync(process.execPath, [...args, __filename, 'child'], { env: { ...process.env, NODE_OPTIONS: options }, encoding: 'utf8' });
    assert.deepStrictEqual([r.stderr, r.stdout, r.status], ['', 'done\n', 0], `${args} ${options}`);
  }
}
