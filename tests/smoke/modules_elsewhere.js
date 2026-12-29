// Modules and what they import where a heap goes on elsewhere: in workers that begin with the library's image, several at a time and while the same modules run
// here, and in a snapshot that was taken once they had run. (Node itself cannot put modules into a snapshot.)
'use strict';
const assert = require('node:assert');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { spawnSync } = require('node:child_process');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os'), v8 = require('node:v8'), vm = require('node:vm');

const load = () => import('./modules/imports/importer.mjs').then((m) => JSON.stringify(m.run(600), (k, v) => (typeof v === 'bigint' ? `${v}n` : v === undefined ? 'undefined' : v)));

/** Two modules, linked and run, whose functions lie on the global object. */
async function linked(warm) {
  const a = new vm.SourceTextModule(`export const fixed = { n: 3 }, word = 'w'; export let count = 0, late; export function add(x) { count += x; return count; }
    export class Box { constructor(v) { this.v = v; } get twice() { return this.v * 2; } } export default (x) => x + 1; export const set = (v) => { late = v; };`);
  const b = new vm.SourceTextModule(`import plus, { fixed, word, count, add, Box, late, set } from 'a';
    globalThis.go = (n) => { let s = 0; for (let i = 0; i < n; i++) { add(1); s += fixed.n + count + plus(i) + new Box(i).twice + word.length; } return s; };
    globalThis.see = () => [fixed.n, word, count, typeof plus, late]; globalThis.set = set;`);
  await b.link(() => a);
  await b.evaluate();
  globalThis.before = [go(10), see()];
  if (warm) { go(20000); for (let i = 0; i < 2000; i++) { set(i); see(); } }
}
function used() {
  const at = see()[2], out = [before, go(10), see()[2] - at];
  for (const v of ['text', undefined, { a: 1 }]) { set(v); out.push(see()[4] === v); }
  out.push(go(30000) - 30000 * at);
  console.log(JSON.stringify(out));
}

if (!isMainThread) {
  load().then((r) => parentPort.postMessage([workerData, r]));
} else if (v8.startupSnapshot.isBuildingSnapshot()) {
  linked(process.argv.includes('warm'));
  v8.startupSnapshot.setDeserializeMainFunction(used);
} else if (process.argv[2] === 'on') {
  (async () => {
    const worker = (n) => new Promise((resolve, reject) => { new Worker(__filename, { workerData: n }).on('message', resolve).on('error', reject); });
    // (some begin while the modules are loaded here)
    const first = [1, 2, 3].map(worker), here = await load(), all = [...await Promise.all(first), ...await Promise.all([4, 5, 6].map(worker))];
    assert.deepStrictEqual(all, [1, 2, 3, 4, 5, 6].map((n) => [n, here]));
    assert.ok(here.length > 100);
    console.log('fine');
  })();
} else {
  const run = (args, env) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ['--no-warnings', '--experimental-vm-modules', ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
    assert.strictEqual(`${status} ${stderr}`, '0 ', `${args} ${JSON.stringify(env)}`);
    return stdout;
  };
  const ways = process.versions.bode ? [{}, { BODE_JIT: 'always' }, { BODE_JIT: 'always,check' }, { BODE_JIT: 'off' }] : [{}];
  for (const env of ways) assert.strictEqual(run([__filename, 'on'], env), 'fine\n');
  if (process.versions.bode) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-modules-')), blob = path.join(dir, 'blob');
    try {
      for (const how of ['cold', 'warm']) {
        run(['--snapshot-blob', blob, '--build-snapshot', __filename, how], {});
        for (const env of ways) assert.strictEqual(run(['--snapshot-blob', blob], env), '[[240,[3,"w",10,"function",null]],' + (how === 'cold' ? '340' : '200340') + ',10,true,true,true,1800420000]\n', how);
      }
    } finally { fs.rmSync(dir, { recursive: true }); }
  }
  console.log('done');
}
