'use strict';
// What a program does whose output nobody reads any more, as in `program | head`: the console forgives one error, the next one ends the program.
const assert = require('node:assert');
const { spawn } = require('node:child_process');

const run = (code, which = 'stdout') => new Promise((resolve) => {
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'pipe'] }), other = which === 'stdout' ? 'stderr' : 'stdout';
  let text = '';
  child[other].on('data', (d) => (text += d));
  child[which].once('data', () => child[which].destroy());
  child.on('close', (status) => resolve([status, /^Error: .*/m.exec(text)?.[0] ?? text]));
});
(async () => {
  const failed = [1, 'Error: write EPIPE'];
  assert.deepStrictEqual(await Promise.all([
    run('setInterval(() => console.log("x"), 5)'),
    run('setInterval(() => console.log("x".repeat(1e5)), 5)'),
    run('process.stdout; setInterval(() => console.log("x"), 5)'),
    run('setInterval(() => process.stdout.write("x"), 5)'),
    run('console.log(1); setTimeout(() => { console.log(2); setTimeout(() => console.error("end"), 50) }, 500)'),
    run('process.stdout.on("error", (e) => { console.error(e.code); process.exit(3) }); setInterval(() => console.log("x"), 5)'),
  ]), [failed, failed, failed, failed, [0, 'end\n'], [3, 'EPIPE\n']]);
  assert.strictEqual((await run('setInterval(() => console.error("x"), 5)', 'stderr'))[0], 1);
  console.log('ok');
})();
