'use strict';
// The memory for machine code gets full, also by a piece that is larger than what is left of it, while functions, generators and async functions that have
// code wait for others. BODE_JIT=small makes it 2 MB, that of regular expressions as well, and 32 KB for WebAssembly.
const assert = require('node:assert');
const { Worker, isMainThread } = require('node:worker_threads');
if (process.argv[2] !== 'child' && isMainThread) {
  const { spawnSync } = require('node:child_process');
  const modes = [['small,heat:20', ''], ['small,heat:20,keyless', ''], ['small,heat:20,twinless', ''], ['small,always', ''], ['small,always,keyless', ''], ['small,always,twinless', ''], ['small,heat:20', 'always,3000'], ['small,heat:20,keyless', 'always,3000'], ['small,heat:20,twinless', 'always,3000']];
  // (when all of these run with a mode for collections, that is the one)
  for (const [BODE_JIT, BODE_GC] of process.env.BODE_GC ? modes.slice(0, 3) : modes) {
    const env = { ...process.env, BODE_JIT };
    if (BODE_GC) env.BODE_GC = BODE_GC;
    const r = spawnSync(process.execPath, [__filename, 'child'], { env, encoding: 'utf8' });
    assert.deepStrictEqual([r.status, r.signal, r.stderr, r.stdout], [0, null, '', 'done\ndone\n'], `${BODE_JIT} ${BODE_GC}`);
  }
  return;
}
const few = process.env.BODE_GC ? 4 : 1;

// `n` statements that can each go wrong in several ways
function body(n, k) {
  const text = [];
  for (let i = 0; i < n; i++) text.push(`if (o.a${i % 7} > x) s += o.b.c * ${i} + list[${i % 5}]; else s = s - f(x, ${i + k}) % 1000;`);
  return text.join('\n');
}
const large = (n, k) => new Function('o', 'list', 'f', 'x', `let s = 0; ${body(n, k)} return s;`);
const o = { a0: 1, a1: 2, a2: 3, a3: 4, a4: 5, a5: 6, a6: 7, b: { c: 2 } }, list = [1, 2, 3, 4, 5];
const f = (a, b) => a * 2 + b;
const plain = (n, k, x) => {
  let s = 0;
  for (let i = 0; i < n; i++) if (i % 7 + 1 > x) s += 2 * i + i % 5 + 1; else s = s - (x * 2 + i + k) % 1000;
  return s;
};

function* counts(n) { let s = 0; for (let i = 0; i < n; i++) s += (yield s + i) ?? 1; return s; }
async function adds(n, wait) { let s = 0; for (let i = 0; i < n; i++) s += await wait(i); return s; }
const later = (i) => i % 8 === 0 ? new Promise((r) => setImmediate(r, i)) : i;

// each level waits in machine code for those below it, which fill the memory
function level(depth, n, k) {
  const it = large(n, k), steps = counts(100);
  let sum = 0, seen = steps.next().value;
  for (let i = 0; i < 60; i++) {
    const x = i % 9;
    assert.strictEqual(it(o, list, f, x), plain(n, k, x));
    if (i === 40 && depth > 0) sum += level(depth - 1, n, k + 1);
    seen += steps.next(x).value;
    sum += x;
  }
  return sum + seen;
}

(async () => {
  const one = level(0, 10, 1), waiting = [adds(200, later), adds(300, later)];
  for (const n of [30, 300, 900, 1800, 60]) {
    if (few > 1 && n > 900) continue;
    assert.strictEqual(level(4 / few, n, n), (4 / few + 1) * one);
    waiting.push(adds(100, later));
    await new Promise(setImmediate);
  }
  assert.deepStrictEqual((await Promise.all(waiting)).slice(0, 3), [19900, 44850, 4950]);

  // each of these patterns has some ten thousand bytes of machine code
  const words = (k) => Array.from({ length: 120 }, (_, i) => `(?:w${k}_${i}[a-f]+(\\d{2,4})?|x${i}\\s*=\\s*"[^"]*")`).join('|');
  for (let k = 0; k < 160 / few; k++) {
    const r = new RegExp(`^(?:${words(k)})$`);
    for (let i = 0; i < 12; i++) {
      assert.strictEqual(r.test(`w${k}_${i * 9}abc123`), true);
      assert.strictEqual(r.exec(`x${i}  = "${k}"`)[0], `x${i}  = "${k}"`);
      assert.strictEqual(r.test(`w${k + 1}_${i}abc`), false);
    }
  }

  // (a, b) => a * b + k, in modules of their own
  for (let k = 0; k < 60; k++) {
    const code = [0x20, 0, 0x20, 1, 0x6c, 0x41, k, 0x6a, 0x0b];
    const bytes = Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, 7, 1, 0x60, 2, 0x7f, 0x7f, 1, 0x7f, 3, 2, 1, 0, 7, 5, 1, 1, 0x66, 0, 0, 10, code.length + 3, 1, code.length + 1, 0, ...code]);
    const { exports } = new WebAssembly.Instance(new WebAssembly.Module(bytes));
    for (let i = 0; i < 300; i++) if (exports.f(i, 3) !== i * 3 + k) assert.fail(`${k} ${i}`);
  }
  if (isMainThread) await new Promise((done, fail) => new Worker(__filename, { argv: ['child'] }).on('error', fail).on('exit', done));
  console.log('done');
})();
