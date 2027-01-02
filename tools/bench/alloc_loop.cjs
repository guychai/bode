// Trial: makes so many functions with scopes, objects and texts as a server does between two collections, with so many objects alive. argv: functions of a round, live objects, KB of other memory read in each round
const [per, live, other] = process.argv.slice(2).map(Number), now = () => performance.now();
const held = []; for (let i = 0; i < live / 3; i++) held.push({ i, f: [i], g: { i } });
const memory = new Int32Array(other * 256 || 1);
let keep, sum = 0, made = 0;
const ring = Array(64).fill(null);
function round(r) {
  for (let i = 0; i < per; i++) { const c = i + r; const f = () => c; ring[i & 63] = f; }
  made += per;
  for (let i = r & 7; i < memory.length; i += 16) sum += memory[i];
}
let r = 0; const until = (ms) => { const t = now(); let n = 0; while (now() - t < ms) { for (let k = 0; k < 20; k++) round(r++); n += 20; } return (now() - t) * 1e6 / n; };
until(1500); process.stdout.write('ready\n');
const ns = until(1500), before = made; console.error(`Y loop ${process.argv.slice(2)}: ${(ns / per).toFixed(1)} ns for a function and its scope, with reading`);
Atomics.isLockFree('tally:tell'); const m = made; until(500); const d = made - m; Atomics.isLockFree('tally:tell'); console.error(`Y made ${d}`);
if (!process.env.ONCE) until(20000); if (sum === 1) keep = held;
