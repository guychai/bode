// Elements of typed arrays at constant indexes, among more numbers than there are registers: random functions, against the same ones that read and write through Reflect.
const assert = require('node:assert');
let seed = 77;
const int = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % n; }, of = (a) => a[int(a.length)];
const KINDS = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Int32Array, Uint32Array, Float32Array, Float64Array];
const NAMES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'];
/** The text of a function; `get` and `set` say how it reads and writes an element. */
function make(lines, get, set) {
  const one = (l) => l.kind === 'set' ? `${set(l.a, l.i, l.x.replace(/@(\w)\[(.*?)\]/g, (_, a, i) => get(a, i)))};` : l.kind === 'if' ? `if (${l.x}) { ${l.in.map(one).join(' ')} } else { ${l.other.map(one).join(' ')} }` : l.kind === 'loop' ? `for (let ${l.x} = 0; ${l.x} < ${l.n}; ${l.x}++) { ${l.in.map(one).join(' ')} }` : l.x.replace(/@(\w)\[(.*?)\]/g, (_, a, i) => get(a, i)) + ';';
  return new Function('get', 'set', 'log', 'gone', `return function (${NAMES.join()}, n) { let ${Array.from({ length: 20 }, (_, i) => `v${i} = ${i * 3 + 1}`).join()}; for (let r = 0; r < n; r++) { ${lines.map(one).join('\n')} } return [${Array.from({ length: 20 }, (_, i) => 'v' + i).join()}]; }`);
}
function lines(n, depth, arrays) {
  const v = () => 'v' + int(20), at = () => of(['0', '1', '2', '3', '5', '8', '13', '15', '15', '14', 'r & 15', 'v3 & 15', '16', '40']), read = () => `@${of(arrays)}[${at()}]`;
  return Array.from({ length: n }, () => {
    const k = int(14);
    if (k < 6) return { x: `${v()} = ${of([`(${read()} ^ ${v()}) | 0`, `(${v()} + ${read()}) | 0`, `(${v()} << ${1 + int(30)}) | (${v()} >>> ${1 + int(30)})`, `${read()}`, `(${read()} + ${read()}) & 0xffffff`, `${v()} ^ (~${v()} & ${read()})`])}` };
    if (k < 10) return { kind: 'set', a: of(arrays), i: at(), x: of([v(), `${v()} ^ ${v()}`, `${read()} + 1`, 'r']) };
    if (k === 10 && depth < 2) return { kind: 'if', x: of([`${v()} & 1`, 'r % 3 === 0', `${v()} > 5`]), in: lines(1 + int(5), depth + 1, arrays), other: lines(int(4), depth + 1, arrays) };
    if (k === 11 && depth < 2) return { kind: 'loop', x: 'q' + depth, n: 2 + int(4), in: lines(1 + int(6), depth + 1, arrays) };
    if (k === 12) return { x: `log(${v()})` };
    if (k === 13 && int(3) === 0) return { x: `if (r === ${20 + int(30)}) gone(${of(arrays)})` };
    return { x: `${v()} = ${v()} | 0` };
  });
}
const places = () => {
  const shared = new ArrayBuffer(256), all = [];
  for (let i = 0; i < NAMES.length; i++) {
    const Kind = KINDS[i % KINDS.length], n = i === 9 ? 6 : 16;
    all.push(i === 10 ? new Uint8Array(new ArrayBuffer(16, { maxByteLength: 32 })) : i === 8 ? new Int32Array(new ArrayBuffer(80, { maxByteLength: 160 }), 8, 16) : i % 3 === 0 ? new Kind(shared, 8 * i, n) : Kind.from({ length: n }, (_, k) => k * 5 - i));
  }
  return all;
};
const run = (f, get, set, how) => {
  const log = [], all = places();
  const gone = (a) => { if (!a.buffer.detached && a.buffer.resizable) a.buffer.resize(a.buffer.byteLength === 12 ? 32 : 12); else if (how % 4 === 3 && !a.buffer.detached) structuredClone(a.buffer, { transfer: [a.buffer] }); };
  const made = f(get, set, (x) => log.push(x), gone);
  for (let k = 0; k < 6; k++) log.push(made(...all, k === 5 ? 60 : 12).join());
  log.push(...all.map((a) => Object.values(a).join()));
  return log.join('\n');
};
const { get, set } = Reflect;
for (let k = 0; k < 70; k++) {
  const l = lines(12 + int(40), 0, NAMES.slice(0, of([1, 2, 2, 3, 4, 11])));
  const plain = make(l, (a, i) => `${a}[${i}]`, (a, i, x) => `${a}[${i}] = ${x}`), slow = make(l, (a, i) => `get(${a}, ${i})`, (a, i, x) => `set(${a}, ${i}, ${x})`);
  assert.strictEqual(run(plain, get, set, k), run(slow, get, set, k), `function ${k}: ${plain}`);
}
// an index that is not there, after others that were: what comes before it has happened
const steps = new Function('a', 'log', 'log.push(a[0], a[3]); a[1] = 9; log.push(a[7]); a[2] = 8; log.push(a[7] === undefined, a[2]); a[7] = 5; return a[4];');
for (let i = 0; i < 3000; i++) { const log = [], a = new Int32Array(i % 500 === 499 ? 6 : 8).fill(i); steps(a, log); assert.deepStrictEqual(log, a.length === 6 ? [i, i, undefined, true, 8] : [i, i, i, false, 8]); assert.strictEqual(a[7], a.length === 6 ? undefined : 5); }
console.log('ok');
