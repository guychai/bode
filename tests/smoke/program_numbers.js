// Numbers of a program that look like those that shapes have in machine code (0x2C000000 and where the shape is in its table, as in src/shape.blood). BODE_JIT=check ended programs
// with them, as if somebody had written a shape into code and not told the one who lets go of shapes. Without it they have to mean what they say, also when the numbers of shapes are
// given out again all the time.
'use strict';
const assert = require('assert');
const { spawnSync } = require('child_process');

// N stands for the number, LOW for a double whose lower half it is
const FORMS = [
  '(x ^ N) | 0', '(x & N) + 1', '(x + N) | 0', '(x - N) | 0', '(N - x) | 0', '(x + -N) | 0', '(x & ~N) | 0', 'x | N', '(x | N) >> 1', 'Math.imul(x, N)', 'x * N', 'x * (N + 0.5)', 'x + LOW', '(x * 1000003) % N', '(N / (x + 1)) | 0',
  'x < N ? 1 : 2', 'x <= N ? 1 : 2', 'x > N ? 1 : 2', 'x >= N ? 1 : 2', 'x > -N ? 1 : 2', 'x === N ? 1 : 2', 'N - 1 < x ? 1 : 2', 'x ? N : 0', 'Math.max(x, N)', 'Math.min(x, N)', 'Math.clz32(x ^ N)',
  // made by the compiler out of others
  '((a, b) => (x ^ ((a << 26) + b)) | 0)(11, N - (11 << 26))', '(x ^ ((N >>> 1) << 1)) | 0', '((t) => ((t >>> 7) | (t << 25)) ^ x)((N << 7) | (N >>> 25))', '((t) => { t++; return t ^ x; })(N - 1)', '((t) => { t--; return t ^ x; })(N + 1)',
  '((t) => { for (let i = 0; i < 4; i++) t = (t + i) | 0; return t ^ x; })(N)', '((a = N) => a ^ x)()', '((t) => { switch (t) { case N: return 1; case N + 1: return 2; case 3: return 3; default: return 4; } })(x)',
  // in memory
  '(ints[3] = N, ints[3] + x)', '(ints.fill(N), ints[1] + x)', '((t) => { for (let i = 0; i < 16; i++) ints[i] = t; return ints[5] + x; })(N)', '(floats[2] = LOW, floats[2] + x)', '(view.setInt32(4, N), view.getInt32(4) + x)',
  '({ a: N }).a + x', '[N, x][x & 1]', 'none[N] === undefined ? x : 0', 'kept(x)', 'frozen.n ^ x', 'Number(BigInt.asIntN(64, BigInt(x) + BigInt(N)) & 0xffffn)', 'BigInt(x) === BigInt(N) ? 1 : 2',
];
function program(forms) {
  const sums = [];
  for (const form of forms) {
    let sum = 0;
    for (let place = 300; place < 620; place += 40) {
      const n = 0x2C000000 + place, low = new Float64Array(new Uint32Array([n, 0x40590000]).buffer)[0];
      const body = form.replaceAll('LOW', low).replace(/-N\b/g, `-${n}`).replace(/\bN\b/g, n);
      const f = new Function('ints', 'floats', 'view', 'none', 'kept', 'frozen', `return (x) => ${body};`)(new Int32Array(16), new Float64Array(4), new DataView(new ArrayBuffer(16)), {},
        new Function(`const k = ${n}; return (x) => x ^ k;`)(), Object.freeze({ n }));
      for (let i = 0; i < 260; i++) sum = (Math.imul(sum, 31) + f(i % 7)) | 0;
    }
    sums.push(sum);
  }
  return sums;
}
const want = JSON.stringify(program(FORMS));
for (const [jit, gc] of [['off', ''], ['always,check', ''], ['check', ''], ['always', 'shapes,3000']]) {
  const r = spawnSync(process.execPath, ['-e', `console.log(JSON.stringify((${program})(${JSON.stringify(FORMS)})))`], { env: { ...process.env, BODE_JIT: jit, BODE_GC: gc }, encoding: 'utf8' });
  assert.deepStrictEqual([jit, r.status, r.signal, r.stderr, r.stdout.trim()], [jit, 0, null, '', want]);
}
console.log(want);
