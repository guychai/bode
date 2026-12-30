// What a thread writes counts as written when its parent has taken it: libraries wait for that before they answer.
'use strict';
const assert = require('node:assert');
const { Worker, isMainThread, parentPort } = require('node:worker_threads');

if (isMainThread) {
  const worker = new Worker(__filename, { stdout: true, stdin: true });
  let text = '', got;
  worker.stdout.setEncoding('utf8').on('data', (s) => { text += s; });
  worker.on('message', (m) => { got = m; });
  worker.stdin.write('to ');
  assert.strictEqual(worker.stdin.writableLength, 3);
  worker.stdin.end('it');
  worker.on('exit', (code) => {
    assert.strictEqual(code, 3);
    assert.deepStrictEqual(got, [0, 4, 4, 0, 70004, true, 0, 'to it']);
    assert.strictEqual(text, `one\n${'x'.repeat(70000)}two\nlast\n`);
  });
} else {
  const { stdout, stdin } = process, seen = [stdout.writableLength];
  process.on('exit', () => { console.log('two'); console.log('last'); });
  console.log('one');
  seen.push(stdout.writableLength);
  process.nextTick(() => seen.push(stdout.writableLength));
  stdout.write('', () => {
    seen.push(stdout.writableLength);
    const more = stdout.write('x'.repeat(70000));
    seen.push(stdout.writableLength + 4, !more);
    stdout.once('drain', () => {
      seen.push(stdout.writableLength);
      let text = '';
      stdin.setEncoding('utf8').on('data', (s) => { text += s; }).on('end', () => { parentPort.postMessage([...seen, text]); process.exit(3); });
    });
  });
}
