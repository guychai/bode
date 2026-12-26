'use strict';
// Many worker threads that echo random messages and end at random moments. Nothing may get lost, change or arrive out of
// order, and nothing may be left behind. Runs in Node too:
//
//   ./bode tests/smoke/workers.js [seed] [rounds]
const { Worker, isMainThread, parentPort, workerData, MessageChannel, BroadcastChannel, receiveMessageOnPort } = require('worker_threads');
const assert = require('assert');
const fs = require('fs');

if (!isMainThread) {
  const cell = new Int32Array(workerData.shared);
  Atomics.add(cell, 0, 1);
  const news = new BroadcastChannel('smoke-workers');
  news.onmessage = ({ data }) => { if (data === 'count') Atomics.add(cell, 1, 1); };
  let inner; // a worker of this one, which gets its messages through a port that travels
  const answer = (port, m) => {
    if (m.kind === 'exit') process.exit(m.code);
    if (m.kind === 'throw') throw new RangeError('on purpose');
    if (m.kind === 'spin') { Atomics.store(cell, 2, 1); for (;;); }
    if (m.kind === 'close') { news.close(); port.close(); return; }
    if (m.kind === 'port') { m.port.on('message', (x) => answer(m.port, x)); return; }
    if (m.kind === 'nest') {
      inner = new Worker(__filename, { workerData });
      inner.postMessage({ kind: 'port', port: m.port }, [m.port]);
      return;
    }
    if (m.shared) Atomics.add(new Int32Array(m.shared), 0, m.n);
    port.postMessage(m, m.move ? [m.value.buffer] : []);
  };
  parentPort.on('message', (m) => answer(parentPort, m));
  return;
}

let state = (+process.argv[2] || Date.now()) >>> 0;
const seed = state, rounds = +process.argv[3] || 4;
const random = (n) => { // mulberry32
  state = (state + 0x6D2B79F5) >>> 0;
  let t = Math.imul(state ^ (state >>> 15), state | 1);
  t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) % n;
};
const pick = (list) => list[random(list.length)];
const text = () => pick(['', 'a', 'plain text ', 'žluťoučký kůň ', '🦄', 'x\0y']).repeat(random(random(8) === 0 ? 3000 : 4));
function bytes() {
  const b = new Uint8Array(random(6) === 0 ? 60000 + random(200000) : random(300));
  for (let i = 0; i < b.length; i += 1 + (b.length >> 6)) b[i] = random(256);
  return b;
}
function value(depth = 0) {
  const some = (f) => Array.from({ length: random(5) }, () => f(depth + 1));
  switch (random(depth > 3 ? 9 : 17)) {
    case 0: return random(2 ** 32) - 2 ** 31;
    case 1: return random(1e9) / 7;
    case 2: return pick([-0, NaN, Infinity, 2 ** 53, true, false, null, undefined]);
    case 3: case 4: return text();
    case 5: return BigInt(random(1e9)) ** BigInt(random(6)) * pick([1n, -1n]);
    case 6: return new Date(random(2 ** 32) * 1000);
    case 7: return bytes();
    case 8: return pick([/a+b/gi, new Float64Array([1.5, -0, NaN]), new Boolean(false), new String('s'), [1, , 3]]);
    case 9: case 10: case 11: return some(value);
    case 12: return new Map(some(value).map((v, i) => [i % 2 ? v : `k${i}`, value(depth + 1)]));
    case 13: return new Set(some(value));
    case 14: { const b = bytes(); return { whole: b, part: b.subarray(b.length >> 1), again: b }; }
    default: { const o = {}; for (const v of some(value)) o[pick(['a', 'b', 'key with spaces', 'ž', 7, '-1'])] = v; if (random(4) === 0) o.self = o; return o; }
  }
}
const event = (w, name) => new Promise((resolve) => w.once(name, resolve));
const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Sends messages in bursts, and compares what comes back. */
async function talk(end, n, shared, sum) {
  const waiting = [];
  let wrong, done;
  const all = new Promise((resolve) => { done = resolve; });
  let got = 0;
  end.on('message', (m) => {
    try {
      const sent = waiting.shift();
      assert.strictEqual(m.n, sent.n);
      assert.deepStrictEqual(m.value, sent.value);
    } catch (e) { wrong ??= e; }
    if (++got === n) done();
  });
  for (let i = 0; i < n; i++) {
    const move = random(8) === 0, v = move ? bytes() : value();
    waiting.push({ n: i, value: move ? v.slice() : v });
    sum.n += i;
    end.postMessage({ n: i, value: v, move, shared }, move ? [v.buffer] : []);
    if (move) assert.strictEqual(v.buffer.byteLength, 0);
    if (random(6) === 0) await nap(random(3));
  }
  await all;
  if (wrong) throw wrong;
}

async function round(r) {
  const shared = new SharedArrayBuffer(16), cell = new Int32Array(shared);
  const workers = Array.from({ length: 8 }, () => new Worker(__filename, { workerData: { shared } }));
  const sum = { n: 0 }, total = new SharedArrayBuffer(4);
  await Promise.all(workers.map(async (w, i) => {
    let end = w;
    if (i % 4 === 1) { // over a channel of its own, for every second of them to a worker of the worker
      const { port1, port2 } = new MessageChannel();
      w.postMessage({ kind: i > 4 ? 'nest' : 'port', port: port2 }, [port2]);
      end = port1;
    }
    await talk(end, 40, total, sum);
    if (end !== w) end.close();
  }));
  assert.strictEqual(Atomics.load(new Int32Array(total), 0), sum.n);
  // all are up now, so all hear it (one has a worker of its own)
  const news = new BroadcastChannel('smoke-workers');
  const up = Atomics.load(cell, 0);
  assert.strictEqual(up, 9);
  news.postMessage('count');
  for (let i = 0; i < 2000 && Atomics.load(cell, 1) < up; i++) await nap(5);
  assert.strictEqual(Atomics.load(cell, 1), up);
  news.close();
  const codes = await Promise.all(workers.map(async (w, i) => {
    const gone = event(w, 'exit');
    if (i === 0) { w.postMessage({ kind: 'exit', code: 40 + r }); return gone; }
    if (i === 2) { const error = event(w, 'error'); w.postMessage({ kind: 'throw' }); assert.strictEqual((await error).message, 'on purpose'); return gone; }
    if (i === 3) { w.postMessage({ kind: 'spin' }); while (Atomics.load(cell, 2) === 0) await nap(1); }
    if (i === 4) { w.postMessage({ kind: 'close' }); return gone; }
    if (i > 5) for (let k = random(30); k > 0; k--) w.postMessage({ n: 0, value: value() }); // some of it on the way
    w.terminate();
    return gone;
  }));
  assert.deepStrictEqual(codes, [40 + r, 1, 1, 1, 0, 1, 1, 1]);
  // of different kinds, so that what one start has prepared is of no use for the next, which comes before the first is done
  await Promise.all(Array.from({ length: 10 }, async (_, i) => {
    const w = new Worker(__filename, { workerData: { shared }, execArgv: pick([[], ['--no-warnings'], ['--no-deprecation']]), env: { ...process.env, TZ: pick(['UTC', 'Asia/Tokyo']) } });
    const gone = event(w, 'exit');
    await talk(w, 3, total, sum);
    w.postMessage({ kind: 'exit', code: i });
    assert.strictEqual(await gone, i);
  }));
  // ended before they are up, or on their way
  await Promise.all(Array.from({ length: 12 }, async () => {
    const w = new Worker(__filename, { workerData: { shared }, execArgv: pick([[], [], ['--no-warnings']]) });
    w.postMessage({ n: 1, value: value() });
    if (random(3) > 0) await nap(random(40));
    await w.terminate(); // (0 or 1, or undefined, as in Node)
  }));
}

(async () => {
  const { port1, port2 } = new MessageChannel();
  for (let i = 0; i < 300; i++) {
    const v = value();
    port1.postMessage(v);
    assert.deepStrictEqual(receiveMessageOnPort(port2).message, v);
  }
  port1.close();
  // the descriptors of shared memory are closed after its collection
  require('v8').setFlagsFromString('--expose-gc');
  const gc = require('vm').runInNewContext('gc');
  const settled = async () => { for (let i = 0; i < 3; i++) { gc(); await nap(20); structuredClone(new SharedArrayBuffer(8)); } return open(); };
  const open = () => (fs.existsSync('/proc/self/fd') ? fs.readdirSync('/proc/self/fd').length : 0);
  await round(0);
  const before = await settled();
  for (let r = 1; r < rounds; r++) await round(r);
  const after = await settled();
  assert.ok(after <= before + 2, `${after - before} descriptors more than before`);
  console.log('ok');
})().catch((e) => { console.error(`seed ${seed}`); throw e; });
