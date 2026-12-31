// replay.mjs STEPS REQUESTS : code of a warm server in caches of code alone, as it is and with copies of the same instruction folded into the first one that ran
import fs from 'node:fs';
const [file, requests] = process.argv.slice(2), N = +requests, raw = fs.readFileSync(file), T = new BigUint64Array(raw.buffer, raw.byteOffset, raw.length >> 3);
const pieces = []; let fun = null;
const text = fs.existsSync(`${file}.log`) ? fs.readFileSync(`${file}.log`, 'latin1') : '';
for (const l of text.split('\n')) {
  let m; if ((m = /^jit: op (\d+) #(\d+) \d+ (\d+)/.exec(l))) fun?.ops.push([+m[1], `${m[2]} ${m[3]}`]); // address, proto and pc
  else if ((m = /^jit: code (\d+) (\d+) #(\d+) (\d*)/.exec(l))) pieces.push(fun = { from: +m[1], to: +m[1] + +m[2], owner: m[3], main: +m[1] + (m[3] === '0' ? 0 : +m[4]), ops: [] });
}
const last = new Map(); for (const p of pieces) for (let a = Math.floor(p.from / 16); a * 16 < p.to; a++) last.set(a, p);
/** Where an address is with one copy: of an instruction in each function that it was merged into (`owner`), or in all. */
function folded(owner) {
  const first = new Map(), known = new Map();
  return (a) => { let r = known.get(a); if (r !== undefined) return r; r = a; const p = last.get(Math.floor(a / 16));
    if (p && a >= p.from && a < p.main && p.ops.length) { let i = 0; while (i + 1 < p.ops.length && p.ops[i + 1][0] <= a) i++; const [at, key] = p.ops[i]; if (a >= at) { const nth = p.ops.slice(0, i).filter((o) => o[1] === key).length, k = `${owner ? p.owner : ''} ${key} ${nth}`; if (!first.has(k)) first.set(k, at); r = first.get(k) + (a - at); } }
    known.set(a, r); return r; };
}
/** With all that ran close together, in the order of addresses. */
function packed(map) {
  const all = [...new Set([...new Set(T)].map((a) => map(Number(a))))].sort((a, b) => a - b), to = new Map(); let at = 0;
  for (let i = 0; i < all.length; i++) { to.set(all[i], at); const d = all[i + 1] - all[i]; at += d <= 15 ? d : 4; }
  return (a) => to.get(map(a));
}
/** Whole pieces that ran, side by side in the order of their first use; `apart`: their main paths there, and what lies beside those elsewhere. */
function moved(apart, inner = (a) => a) {
  const to = new Map(), rest = new Map(); let at = 1e9, off = 2e9; const known = new Map();
  return (x) => { let r = known.get(x); if (r !== undefined) return r; const a = inner(x), p = last.get(Math.floor(a / 16)); r = a;
    if (p && a >= p.from && a < p.to) { if (!apart || a < p.main) { if (!to.has(p)) { to.set(p, at); at += Math.ceil(((apart ? p.main : p.to) - p.from) / 16) * 16; } r = to.get(p) + (a - p.from); } else { if (!rest.has(p)) { rest.set(p, off); off += Math.ceil((p.to - Math.max(p.main, p.from)) / 16) * 16; } r = rest.get(p) + (a - Math.max(p.main, p.from)); } }
    known.set(x, r); return r; };
}
class Cache { constructor(bytes, ways) { this.sets = bytes / 64 / ways; this.ways = ways; this.tag = new Float64Array(bytes / 64).fill(-1); this.misses = 0; }
  take(line) { const s = (line % this.sets) * this.ways, t = this.tag; if (t[s] === line) return true; let i = 1; while (i < this.ways && t[s + i] !== line) i++; const hit = i < this.ways; if (!hit) { i = this.ways - 1; this.misses++; } for (; i > 0; i--) t[s + i] = t[s + i - 1]; t[s] = line; return hit; } }
const SIZES = [['32K', 32768, 8], ['256K', 262144, 16], ['512K', 524288, 16], ['1M', 1048576, 16]];
const same = (a) => a, each = folded(true), one = folded(false), kind = (a) => { const p = last.get(Math.floor(a / 16)); return !p ? 'elsewhere' : p.owner === '0' ? 'exits' : a < p.main ? 'main paths' : 'beside them'; };
for (const [name, map] of [['as it is', same], ['packed', packed(same)], ...(pieces.length ? [['pieces side by side', moved(false)], ['main paths side by side', moved(true)], ['one copy in each function', each], ['the same, main paths so', moved(true, each)], ['one copy at all', one], ['one in each, packed', packed(each)], ['one at all, packed', packed(one)]] : [])]) {
  const whose = new Map();
  const l1 = new Cache(32768, 8), rest = SIZES.slice(1).map(([, b, w]) => new Cache(b, w)), lines = new Set(); let had = -1, own = 0, warm = 0;
  // (the first third fills the caches)
  const from = Math.floor(T.length / 3); for (let i = 0; i < T.length; i++) { if (i === from) { l1.misses = 0; for (const c of rest) c.misses = 0; warm = 1; } const a = map(Number(T[i])), line = Math.floor(a / 64); if (line === had) continue; had = line; if (warm) lines.add(line); if (!l1.take(line)) rest.forEach((c, k) => { if (!c.take(line) && k === 1 && warm) { const w = kind(Number(T[i])); whose.set(w, (whose.get(w) ?? 0) + 1); } }); }
  const n = N * 2 / 3; console.log(`${name.padEnd(28)} instructions ${(T.length / N).toFixed(0)}, misses a request: 32K ${(l1.misses / n).toFixed(0)}, 256K ${(rest[0].misses / n).toFixed(0)}, 512K ${(rest[1].misses / n).toFixed(0)}, 1M ${(rest[2].misses / n).toFixed(0)}; code touched in all ${(lines.size * 64 / 1024).toFixed(0)} KB; whose at 512K: ${[...whose].map(([k, v]) => `${k} ${(v / n).toFixed(0)}`).join(', ')}`);
}
const lib = new Map(); for (let i = 0; i < T.length; i++) { const p = last.get(Number(T[i]) >= 0 ? Math.floor(Number(T[i]) / 16) : 0); const k = !p ? 'elsewhere' : p.owner === '0' ? 'exits' : Number(T[i]) < p.main ? 'main paths' : 'beside them'; lib.set(k, (lib.get(k) ?? 0) + 1); }
console.log([...lib].map(([k, v]) => `${k} ${(v / N).toFixed(0)}`).join(', '));
