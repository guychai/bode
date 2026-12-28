'use strict';
// Worker threads made from a template of an engine (BODE_THREADS=1, src/template.blood): copies equal what they are copies of, know what they are
// themselves, and see nothing of each other. Starts itself again with the switch on, also where the system gives little.
//
//   ./bode tests/smoke/templates.js
const { Worker, isMainThread, parentPort, workerData, threadId, getEnvironmentData, setEnvironmentData } = require('worker_threads');
const assert = require('assert');
const { spawnSync } = require('child_process');

const kKeys = 6, kAtOnce = 4; // more keys than there are places for templates

if (!isMainThread) {
  const { randomUUID } = require('crypto'), fs = require('fs'), changed = [];
  // what another one has changed must not be here
  const change = (name, object, key, value) => { changed.push(`${name} ${!Object.hasOwn(object, key)}`); object[key] = value; };
  change('a prototype', Array.prototype, 'extra', threadId);
  change('a module', fs, 'extra', threadId);
  change('process', process, 'extra', threadId);
  change('the global object', globalThis, 'extra', threadId);
  change('an array of the library', require('http').METHODS, 'extra', threadId);
  const big = Array.from({ length: 3000 }, (_, i) => ({ i, text: `${threadId}:${i}`, list: [i] })), map = new Map(big.map((o) => [o.text, o]));
  delete Object.prototype.__lookupGetter__;
  for (let i = 0; i < 3; i++) globalThis.gc?.();
  // functions that are compiled only now, from syntax trees that the template has
  const late = [require('util').format('%s %d %j', 'a', 1, { b: 2 }), require('url').format({ host: 'h', pathname: '/p' }), require('path').win32.join('a', 'b'), require('querystring').stringify({ a: [1, 2] }), new Intl.NumberFormat('en').format(12345.5)];
  parentPort.once('message', (back) => {
    parentPort.postMessage({ threadId, workerData, env: process.env.NODE_KEY, own: process.env.OWN, changed, uuid: randomUUID(), random: Math.random(), late, back, data: getEnvironmentData('d'), extra: Array.prototype.extra, argv: process.argv.slice(2),
      good: big.every((o, i) => o.i === i && map.get(`${threadId}:${i}`) === o && o.list[0] === i), age: performance.now() });
  });
} else if (process.argv[2] === 'on') {
  setEnvironmentData('d', { deep: [1] });
  const run = (key, i) => new Promise((resolve, reject) => {
    let got;
    const w = new Worker(__filename, { env: { ...process.env, NODE_KEY: `${key}`, OWN: `${i}` }, workerData: { key, i }, argv: [`${i}`], execArgv: key % 2 ? ['--no-deprecation'] : [] });
    w.on('message', (m) => { got = m; }); w.on('error', reject); w.on('exit', (code) => (code === 0 ? resolve(got) : reject(new Error(`ended with ${code}`))));
    w.postMessage(i);
  });
  (async () => {
    const seen = new Set(), all = [];
    for (let round = 0; round < 2; round++) {
      for (let key = 0; key < kKeys; key += 2) all.push(...await Promise.all(Array.from({ length: kAtOnce * 2 }, (_, i) => run(key + i % 2, i))));
    }
    for (const m of all) {
      const { key, i } = m.workerData;
      assert.deepStrictEqual([m.env, m.own, m.back, m.argv, m.extra, m.good, m.data], [`${key}`, `${i}`, i, [`${i}`], m.threadId, true, { deep: [1] }]);
      assert.deepStrictEqual(m.changed.filter((c) => !c.endsWith('true')), []);
      assert.deepStrictEqual(m.late, ['a 1 {"b":2}', 'h/p', 'a\\b', 'a=1&a=2', '12,345.5']);
      assert.ok(m.age > 0 && m.age < 60000, `${m.age}`);
      for (const x of [m.uuid, m.random, m.threadId]) { assert.ok(!seen.has(x)); seen.add(x); }
    }
    assert.strictEqual(all.length, kKeys * kAtOnce * 2);
    console.log('done');
  })();
} else {
  const env = { ...process.env, BODE_THREADS: '1', BODE_TEMPLATE: 'check' };
  // a limit of addresses, where tables are copied instead of mapped, and of the size of files, where there can be no template
  for (const [limit, copies] of [['', true], ['ulimit -v 16000000; ', true], ['ulimit -f 1000; ', false]]) {
    const r = spawnSync('/bin/sh', ['-c', `${limit}exec "$0" "$@"`, process.execPath, '--expose-gc', __filename, 'on'], { env, encoding: 'utf8' });
    assert.deepStrictEqual([r.status, r.signal, r.stdout], [0, null, 'done\n'], `${limit}\n${r.stderr}`);
    const same = r.stderr.match(/a copy is the same/g)?.length ?? 0;
    // of those at once two never are copies, and a third one is not if the first was ready before it was asked for
    assert.ok(copies ? same >= kKeys * (kAtOnce - 3) * 2 : same === 0, `${limit}${same} copies`);
  }
  console.log('templates ok');
}
