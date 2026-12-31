// BigInts of 1 to 12,000 bits in hot loops: machine code calculates with them without the interpreter, in memory that is used again. The results are compared with the same
// numbers put together from small pieces, and with Node's by a sum of all of them.
let s = 1;
const bits = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; };
// a third of them with long runs of zeros and ones
const any = (n) => {
  const runs = bits() % 3 === 0;
  let x = 0n;
  for (let i = 0; i < n; i += 32) x = (x << 32n) | BigInt(runs ? [0, 0xFFFFFFFF, 1, 0x80000000][bits() % 4] : bits());
  x = BigInt.asUintN(n, x);
  return bits() % 2 ? -x : x;
};
let sum = 0n;
const M = (1n << 89n) - 1n;
const add = (x) => { sum = (sum * 31n + x) % M; };
const text = (f) => { try { return f(); } catch (e) { return `${e.name}: ${e.message}`; } };

const loops = {
  '+ and -': (a, b) => { for (let i = 0; i < a.length; i++) { const x = a[i], y = b[i], z = x + y; if (z - y !== x || y - z !== -x) return i; add(z); } },
  '*': (a, b) => { for (let i = 0; i < a.length; i++) { const x = a[i], y = b[i], z = x * y; if (z !== y * x || (x + 1n) * y - y !== z) return i; add(z); } },
  'squares': (a, b) => { for (let i = 0; i < a.length; i++) { const x = a[i], y = b[i]; if ((x + y) * (x + y) - x * x - y * y !== 2n * x * y) return i; add(x * x); } },
  '/ and %': (a, b) => { for (let i = 0; i < a.length; i++) { const x = a[i], y = b[i] === 0n ? 3n : b[i], q = x / y, r = x % y; if (q * y + r !== x || (r < 0n) !== (x < 0n && r !== 0n) || (r < 0n ? -r : r) >= (y < 0n ? -y : y)) return i; add(q); add(r); } },
  'by the same': (a, b) => { const p = b[3] === 0n ? 5n : b[3]; let z = 1n; for (let i = 0; i < a.length; i++) { z = (z * a[i] + 1n) % p; add(z); } },
  '&, | and ^': (a, b) => { for (let i = 0; i < a.length; i++) { const x = a[i], y = b[i], z = x & y, o = x | y; if (z + o !== x + y || o - z !== (x ^ y) || ~x !== -x - 1n) return i; add(z); add(x ^ y); } },
  '<< and >>': (a, b) => { for (let i = 0; i < a.length; i++) { const x = a[i], n = b[i] & 255n, z = x << n; if (z >> n !== x || x << -n !== x >> n || z !== x * 2n ** n) return i; add(x >> n); add(z); } },
  'asUintN and asIntN': (a) => { for (let i = 0; i < a.length; i++) { const x = a[i], u = BigInt.asUintN(200, x), v = BigInt.asIntN(200, x); if (u !== (x & (1n << 200n) - 1n) || (v !== u && v !== u - (1n << 200n)) || BigInt.asUintN(64, x) !== (x & 0xFFFFFFFFFFFFFFFFn)) return i; add(v); add(BigInt.asIntN(64, x)); add(BigInt.asUintN(65, x)); } },
  'order': (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) { const x = a[i], y = b[i], less = x - y < 0n; if ((x < y) !== less || (x >= y) === less || (x > y) !== (y < x) || (x === y) !== (x - y === 0n) || x !== x + 0n) return i; if (less) n++; } add(BigInt(n)); },
  'one more or less': (a) => { for (let i = 0; i < a.length; i++) { let x = a[i]; x++; if (x !== a[i] + 1n) return i; x--; x--; if (x !== a[i] - 1n || -x !== 1n - a[i]) return i; add(x); } },
  'texts': (a) => { for (let i = 0; i < a.length; i++) { const x = a[i], t = x.toString(), h = x.toString(16), m = x.toString(7); if (BigInt(t) !== x || BigInt((x < 0n ? h.replace('-', '0x') : `0x${h}`)) !== (x < 0n ? -x : x) || m.length < h.length - 1) return i; add(BigInt(t.length + m.length)); } },
};
for (const size of [64, 65, 128, 200, 256, 384, 521, 1024, 2100, 4096, 6200, 12000]) {
  const count = size < 600 ? 120 : 12;
  const a = Array.from({ length: count }, (_, i) => any(i % 5 === 0 ? 1 + bits() % size : size)), b = Array.from({ length: count }, (_, i) => any(i % 3 === 0 ? 1 + bits() % size : size));
  // the same twice, the same cell, and neighbours of each other
  b[1] = a[1]; b[2] = a[2] + 0n; b[4] = -a[4]; b[5] = a[5] + 1n; a[6] = b[6] * b[7]; a[7] = b[7] * b[8] - 1n; b[9] = 1n << BigInt(size - 1); a[10] = 0n; b[11] = 0n;
  for (const [name, f] of Object.entries(loops)) for (let round = 0; round < (size < 600 ? 4 : 2); round++) {
    const wrong = f(a, b);
    if (wrong !== undefined) console.log(`${name} of ${size} bits is wrong for ${a[wrong]} and ${b[wrong]}`);
  }
  console.log(size, sum.toString(36));
}

// numbers that are kept do not change when others take the memory of dead ones
const kept = [], twin = [];
for (let i = 0; i < 3000; i++) { const x = any(1 + bits() % 1500); kept.push(x * 3n); twin.push(x.toString(16)); if (i % 7 === 0) { kept.shift(); twin.shift(); } }
console.log(kept.every((x, i) => (x / 3n).toString(16) === twin[i]), new Set(kept).size === new Set(twin).size);

// what cannot be, in code that is hot
const zero = (a, b) => a / b, rest = (a, b) => a % b, up = (a, b) => a << b;
let big = 1n << 300n;
for (let i = 0; i < 3000; i++) { zero(big, 7n); rest(big, big - 1n); up(big, 5n); }
console.log(text(() => zero(big, 0n)), text(() => rest(big, 0n)), text(() => up(big, big)), text(() => up(1n, 1n << 40n)), up(big, -big), up(-big, -big), text(() => zero(big, 1)));
console.log(Number(big + 1n), Number((1n << 1024n) - (1n << 970n)), Number((1n << 1024n) - (1n << 970n) - 1n), Number(-(1n << 64n) - 2049n), Number((1n << 53n) + 1n), parseFloat(String(3n ** 80n)) === Number(3n ** 80n));
