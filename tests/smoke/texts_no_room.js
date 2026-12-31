// Texts that are too large for the memory, in messages, JSON and the texts of buffers: an error that can be caught, not the end of the process.
'use strict';
const { spawnSync } = require('node:child_process'), fs = require('node:fs'), v8 = require('node:v8'), { MessageChannel, receiveMessageOnPort } = require('node:worker_threads');
v8.setFlagsFromString('--expose-gc');
const gc = require('node:vm').runInNewContext('gc'), MB = 1 << 20;
// The memory for machine code is there from here on. If it came between looking at the size of the process and the limit, there would be nothing left from the start.
const same0 = (x) => x;
for (let i = 0; i < 3e5; i++) same0(i);
/** From now on the process gets so many bytes more. */
function limit(more) {
  spawnSync('true'); gc(); gc();
  const now = Number(/^VmSize:\s*(\d+)/m.exec(fs.readFileSync('/proc/self/status', 'latin1'))[1]) * 1024;
  const r = spawnSync('prlimit', ['--pid', `${process.pid}`, `--as=${now + more}:unlimited`]);
  if (r.status !== 0) throw new Error(`prlimit: ${r.error ?? r.stderr}`);
}
/** `size` MB of text in `n` strings whose parts nobody has put together yet. */
const texts = (n, size, c = 'x') => Array(n).fill(c.repeat(size * MB / n)).map((s, i) => s + i);
const { port1, port2 } = new MessageChannel(), same = (k, v) => v;
const cases = {
  'postMessage': [() => texts(150, 150), (v) => port1.postMessage(v)],
  'postMessage, short ones': [() => texts(3000, 150), (v) => port1.postMessage(v)],
  'postMessage, wide ones': [() => texts(150, 150, '\u0416'), (v) => port1.postMessage(v)],
  'postMessage, as the library writes it': [() => ({ v: texts(150, 150), e: new Error('text') }), (v) => port1.postMessage(v)],
  // (texts themselves need no copy)
  'structuredClone': [() => texts(2, 150), (v) => structuredClone(v)],
  'structuredClone, with an error': [() => ({ v: texts(150, 150), e: new Error('text') }), (v) => structuredClone(v)],
  'serialize': [() => texts(150, 150), (v) => v8.serialize(v)],
  'deserialize': [() => v8.serialize(texts(150, 150)), (v) => v8.deserialize(v)],
  'deserialize, as the library reads it': [() => v8.serialize({ v: texts(150, 150), e: new Error('text') }), (v) => v8.deserialize(v)],
  'receive': [() => { for (let i = 0; i < 3; i++) port1.postMessage(texts(150, 150)); }, () => receiveMessageOnPort(port2)],
  'numbers': [() => v8.serialize(Array.from({ length: 9e6 }, () => 1)), (v) => v8.deserialize(v)],
  'JSON': [() => texts(150, 150), (v) => JSON.stringify(v)],
  'JSON, one text': [() => texts(1, 150), (v) => JSON.stringify(v)],
  'JSON, one that is escaped': [() => ['\n'.repeat(40 * MB) + 1], (v) => JSON.stringify(v)],
  'JSON, short ones': [() => texts(3000, 150), (v) => JSON.stringify(v)],
  'JSON, a long key': [() => [{ [texts(1, 40)[0]]: 1 }, { [texts(1, 40)[0]]: 1 }], (v) => JSON.stringify(v)],
  'JSON, a replacer': [() => texts(150, 150), (v) => JSON.stringify(v, same)],
  'JSON, a replacer, escaped': [() => ['\n'.repeat(40 * MB) + 1], (v) => JSON.stringify(v, same)],
  'latin1': [() => Buffer.alloc(150 * MB, 97), (v) => v.toString('latin1')],
  'utf8': [() => Buffer.alloc(150 * MB, 97), (v) => v.toString()],
  'hex': [() => Buffer.alloc(50 * MB, 97), (v) => v.toString('hex')],
};
if (process.argv[2] === undefined) {
  // (each in a process of its own: what the one before gave back would be there for the next)
  for (const name of Object.keys(cases)) {
    const r = spawnSync(process.execPath, [__filename, name], { encoding: 'utf8' });
    process.stdout.write(r.stdout || `${name}: ${r.status ?? r.signal} ${r.stderr.slice(0, 400)}\n`);
  }
} else {
  const name = process.argv[2], [make, use] = cases[name], v = make(), said = new Set();
  // wherever the memory ends: some may still fit the first time, as what is free already counts as well, but never into the last
  for (const left of [100, 40, 10]) {
    limit(left * MB);
    try { use(v); } catch (e) { said.add(`${e.name}: ${e.message}`); }
    // (what is small still goes)
    if (JSON.stringify(structuredClone([JSON.stringify({ a: 'b' })])) !== '["{\\"a\\":\\"b\\"}"]') said.add('something else');
  }
  console.log(`${name}: ${[...said].join(', ') || 'no error'}`);
  process.exit();
}
