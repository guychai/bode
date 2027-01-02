// Trial: takes places for objects as a server does. argv: NAME=NUMBER...
//   live   objects alive          walk   KB of other memory read for 800 objects, going on through `of` MB
//   far    lines of other memory read for 800 objects, here and there in `of` MB
//   large  one object of so many has a block of memory of its own      code   different functions that take turns
const o = { live: 56000, walk: 0, far: 0, of: 64, large: 0, code: 1, secs: 1.5 };
for (const a of process.argv.slice(2)) { const [k, v] = a.split('='); o[k] = Number(v); }
const now = () => performance.now(), held = []; for (let i = 0; i < o.live / 3; i++) held.push({ i, f: [i], g: { i } });
const memory = new Int32Array(o.walk || o.far ? o.of << 18 : 16), ring = Array(64).fill(null);
memory.fill(1); let sum = 0, at = 0;
// each makes 20 functions with their scopes: 40 objects
const list = [];
for (let k = 0; k < o.code; k++) {
  const big = o.large ? Math.max(1, Math.round(40 / o.large)) : 0, lines = [];
  for (let j = 0; j < 20 - big / 2; j++) lines.push(`{ const c = i + ${j + k}; ring[${(j + k) & 63}] = () => c; }`);
  for (let j = 0; j < big; j++) lines.push(`ring[${(j * 7 + k) & 63}] = { a: i, b: ${k}, c: i, d: ${j}, e: i, f: 1 };`);
  list.push(new Function('ring', 'i', lines.join('\n')));
}
let turn = 0;
function round() {
  for (let i = 0; i < 20; i++) { list[turn](ring, i); if (++turn === list.length) turn = 0; }
  const to = at + (o.walk << 8); for (; at < to; at += 16) sum += memory[at]; if (at + (o.walk << 8) >= memory.length) at = 0;
  for (let i = 0, x = at | 1; i < o.far; i++) { x = (Math.imul(x, 1664525) + 1013904223) | 0; sum += memory[(x >>> 4) % memory.length]; at = x; }
}
const until = (ms) => { const t = now(); let n = 0; while (now() - t < ms) { for (let k = 0; k < 20; k++) round(); n += 20; } return (now() - t) * 1e6 / n; };
until(o.code > 1 ? 4000 : 1500); process.stdout.write('ready\n');
console.error(`Y loop ${process.argv.slice(2)}: ${(until(o.secs * 1000) / 800).toFixed(1)} ns for an object, all included`);
if (!process.env.ONCE) until(25000); if (sum === 1) console.log(held);
