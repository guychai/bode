'use strict';
// What NODE_DEBUG=stream and NODE_DEBUG=timer print, and that nothing is said without them. Node runs this file the same.
const assert = require('assert');
const { spawnSync } = require('child_process');

if (process.argv[2] === 'stream') {
  const { Readable, Writable } = require('stream');
  let n = 0;
  const from = new Readable({ highWaterMark: 3, read() { this.push(n++ < 2 ? 'ab' : null); } });
  from.pipe(new Writable({ highWaterMark: 1, write(chunk, encoding, cb) { setImmediate(cb); } }));
} else if (process.argv[2] === 'timer') {
  clearTimeout(setTimeout(() => {}, 1e6));
  setTimeout(() => {}, 1);
} else {
  const lines = (what, NODE_DEBUG) => {
    const { stderr, status } = spawnSync(process.execPath, [__filename, what], { env: { ...process.env, NODE_DEBUG }, encoding: 'utf8' });
    assert.strictEqual(status, 0, stderr);
    return stderr.replace(/^(\w+) \d+: /gm, '$1 ').replace(/lists \d+/g, 'lists N').split('\n').slice(0, -1);
  };
  assert.deepStrictEqual(lines('stream', ''), []);
  assert.deepStrictEqual(lines('stream', 'streams,net'), []);
  const said = lines('stream', 'net,str*');
  assert.deepStrictEqual(said.slice(0, 11), ['pipe count=1 opts=undefined', 'resume', 'resume false', 'read 0', 'need readable false', 'length less than watermark true', 'do read', 'push ab', 'emitReadable', 'emitReadable true', 'flow'].map((s) => `STREAM ${s}`));
  for (const each of ['ondata', 'dest.write false', 'false write response, pause 0', 'call pause', 'pipeOnDrain 1', 'push null', 'onEofChunk', 'endReadable', 'endReadableNT', 'onend', 'onfinish', 'unpipe', 'onunpipe', 'cleanup']) assert.ok(said.includes(`STREAM ${each}`), each);
  assert.deepStrictEqual(lines('timer', 'TIMER'), ['no 1000000 list was found in insert, creating a new one', 'unenroll: list empty', 'no 1 list was found in insert, creating a new one', 'process timer lists N', 'timeout callback 1', '1 list empty'].map((s) => `TIMER ${s}`));
  console.log('ok');
}
