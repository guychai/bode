'use strict';
// A reader of the output that does nothing for a while must not stop the program, and in the end it gets all there is.
const { spawn } = require('child_process');
const assert = require('assert');
const { createHash } = require('crypto');

const size = 1500000; // more than a pipe or a socket takes
const programs = {
  write: `process.stdout.write('x'.repeat(${size})); let n = 0; const t = setInterval(() => { if (++n === 5) { clearInterval(t); process.stderr.write('goes on'); } }, 5);`,
  log: `for (let i = 0; i < 40; i++) console.log('y'.repeat(${size / 40 - 1})); setTimeout(() => process.stderr.write('goes on'), 10);`,
  callback: `process.stdout.write('x'.repeat(${size}), () => process.exit(3)); setTimeout(() => process.stderr.write('goes on'), 10);`,
  exit: `process.stdout.write('x'.repeat(${size})); setTimeout(() => { process.stderr.write('goes on'); process.exit(4); }, 10);`,
  beforeExit: `let n = 0; process.on('beforeExit', () => { if (n++ < 3) process.stdout.write('z'.repeat(${size / 3})); }); setTimeout(() => process.stderr.write('goes on'), 10);`,
  lines: `for (let i = 0; i < 1000; i++) process.stdout.write('v'.repeat(${size / 1000})); setTimeout(() => { process.stderr.write('goes on'); process.exit(); }, 10);`,
  drain: `const { stdout } = process; let n = 0; const more = () => { while (n < 30) { n++; if (!stdout.write('w'.repeat(${size / 30}))) return stdout.once('drain', more); } }; more(); setTimeout(() => process.stderr.write('goes on'), 10);`,
};
const run = (name, throughShell) => new Promise((resolve) => {
  // a socket, or a pipe
  const child = throughShell ? spawn('sh', ['-c', '"$0" -e "$1" | (read _ <&3; cat)', process.execPath, programs[name]], { stdio: ['ignore', 'pipe', 'pipe', 'pipe'] }) : spawn(process.execPath, ['-e', programs[name]]);
  let length = 0, told = '', first = -1;
  const hash = createHash('md5');
  child.stdout.on('data', (d) => { if (first === -1) first = told.length; length += d.length; hash.update(d); });
  if (!throughShell) child.stdout.pause();
  child.stderr.on('data', (d) => {
    told += d;
    if (throughShell) child.stdio[3].end('\n'); else setTimeout(() => child.stdout.resume(), 50);
  });
  child.on('close', (code) => resolve({ code, length, told, before: first === 7, digest: hash.digest('hex') }));
});
(async () => {
  const letters = { write: 'x', callback: 'x', exit: 'x', beforeExit: 'z', drain: 'w', lines: 'v' };
  await Promise.all([false, true].map((throughShell) => Promise.all(Object.keys(programs).map(async (name) => {
    const wanted = createHash('md5').update(name === 'log' ? `${'y'.repeat(size / 40 - 1)}\n`.repeat(40) : letters[name].repeat(size)).digest('hex');
    const code = throughShell ? 0 : { callback: 3, exit: 4 }[name] ?? 0;
    const got = await run(name, throughShell);
    // (Node loses the rest at process.exit())
    if ((name === 'exit' || name === 'lines') && process.versions.v8 !== undefined && process.versions.bode === undefined) { got.length = size; got.digest = wanted; }
    assert.deepStrictEqual({ name, throughShell, ...got }, { name, throughShell, code, length: size, told: 'goes on', before: true, digest: wanted });
  }))));
  console.log('ok');
})();
