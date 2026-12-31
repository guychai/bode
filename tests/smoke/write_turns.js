'use strict';
// 'beforeExit' comes again after output that was too much for one write to a pipe, whether the reader is quick or slow,
// and not after output that went out at once.
const { spawn } = require('child_process');
const assert = require('assert');
const ways = {
  stream: (size) => `process.stdout.write('z'.repeat(${size}))`,
  bytes: (size) => `process.stdout.write(Buffer.alloc(${size}, 'z'))`,
  console: (size) => `console.log('z'.repeat(${size - 1}))`,
};
const run = (way, size, slow) => new Promise((resolve) => {
  const program = `let n = 0; process.on('beforeExit', () => { if (n++ < 3) ${ways[way](size)}; process.stderr.write('b'); });`;
  const child = spawn('sh', ['-c', `"$0" -e "$1" | (${slow ? 'sleep 0.2; ' : ''}cat)`, process.execPath, program], { stdio: ['ignore', 'pipe', 'pipe'] });
  let length = 0, told = '';
  child.stdout.on('data', (d) => { length += d.length; });
  child.stderr.on('data', (d) => { told += d; });
  child.on('close', () => resolve({ way, size, slow, length, told }));
});
(async () => {
  for (const way in ways) {
    await Promise.all([10, 60000, 70000, 500000].flatMap((size) => [false, true].map(async (slow) => {
      const often = size > 65536;
      assert.deepStrictEqual(await run(way, size, slow), { way, size, slow, length: often ? 3 * size : size, told: often ? 'bbbb' : 'b' });
    })));
  }
  // what the stream still holds goes out before the end
  const child = spawn('sh', ['-c', '"$0" -e "$1" | cat', process.execPath, 'for (let i = 0; i < 5; i++) process.stdout.write("z".repeat(70000), () => i === 4 && process.exit())'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let length = 0;
  for await (const d of child.stdout) length += d.length;
  assert.strictEqual(length, 350000);
  console.log('ok');
})();
