// layers.mjs NAME BIN [LAYER] : microseconds of a request by layer: whose JavaScript was under way, and what it was doing
import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
const [name, bin, only] = process.argv.slice(2), EXE = fs.realpathSync(bin), read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const raw = fs.readFileSync(name), T = new BigUint64Array(raw.buffer, raw.byteOffset, raw.length >> 3);
const names = new Map(), code = [], shared = [];
for (const l of read(`${name}.log`).split('\n')) {
  let m = /^jit: code (\d+) (\d+) #(\d+) (.*)/.exec(l);
  if (m) { code.push([+m[1], +m[1] + +m[2], m[3] === '0' ? 'X ' + m[4] : 'J' + m[3]]); continue; }
  m = /^jit: (.*?)#(\d+) at \d+ of \d+(?: from (\d+) in (\S+))?/.exec(l);
  if (m) { names.set(m[2], [m[1] || 'anon:' + m[3], m[4] ?? '']); continue; }
  m = /^jit: shared (\d+) (.*)/.exec(l); if (m && m[1] !== '0') shared.push([+m[1], m[2]]);
}
for (const l of read(`${name}.map`).split('\n')) {
  const m = /^([0-9a-f]+) ([0-9a-f]+) (.*)/.exec(l); if (!m) continue; const a = parseInt(m[1], 16);
  const j = /^(?:JS|Eval|Script|Function|LazyCompile|RegExp):?[*~^+]?'?(.*)/.exec(m[3]); let id = 'S' + m[3];
  if (j && !m[3].startsWith('RegExp')) { const q = /^(\S*) (.*?):(\d+):\d+$/.exec(j[1]); id = 'N' + code.length; names.set(String(code.length), q ? [q[1] || 'anon:' + q[3], q[2]] : [j[1], '']); }
  code.push([a, a + parseInt(m[2], 16), id]);
}
{ // (memory of code is used again: the last one counts)
  const G = new Map(), all = code.splice(0); all.forEach((c, i) => { for (let g = c[0] >> 0, a = Math.floor(c[0] / 16); a * 16 < c[1]; a++) G.set(a, i); });
  let last = -1, from = 0, prev = -9; for (const [a, i] of [...G].sort((x, y) => x[0] - y[0])) { if (i !== last || a !== prev + 1) { if (last >= 0) code.push([Math.max(from * 16, all[last][0]), Math.min((prev + 1) * 16, all[last][1]), all[last][2]]); last = i; from = a; } prev = a; }
  if (last >= 0) code.push([Math.max(from * 16, all[last][0]), Math.min((prev + 1) * 16, all[last][1]), all[last][2]]); }
code.sort((x, y) => x[0] - y[0]); shared.sort((a, b) => a[0] - b[0]);
const maps = read(`${name}.maps`).split('\n').filter(Boolean).map((l) => { const p = l.split(/\s+/), [a, b] = p[0].split('-').map((x) => parseInt(x, 16)); return { a, b, x: p[1].includes('x'), off: parseInt(p[2], 16), f: p[5] ?? '' }; });
const base = Math.min(...maps.filter((m) => m.f === EXE && m.off === 0).map((m) => m.a));
const bias = (() => { const h = fs.readFileSync(bin).readUInt16LE(16); return h === 2 ? 0 : base; })();
const S = execFileSync('nm', ['-C', '--defined-only', bin], { encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n').map((l) => /^([0-9a-f]+) [tTwWiu] (.*)/.exec(l)).filter(Boolean).map((m) => [bias + parseInt(m[1], 16), m[2]]).sort((a, b) => a[0] - b[0]);
const find = (L, a) => { let lo = 0, hi = L.length; while (lo < hi) { const m = (lo + hi) >> 1; if (L[m][0] <= a) lo = m + 1; else hi = m; } return L[lo - 1]; };
const at = new Map();
const what = (a) => { let r = at.get(a); if (r === undefined) at.set(a, r = look(a)); return r; };
function look(a) {
  const c = find(code, a);
  if (c && a < c[1]) return /^[JN]\d/.test(c[2]) ? ['js', ...(names.get(c[2].slice(1)) ?? ['?', ''])] : ['shared', c[2].slice(1)];
  for (const m of maps) if (m.x && a >= m.a && a < m.b) return m.f === '[vdso]' ? ['vdso', 'clock'] : m.f === EXE ? ['nat', find(S, a)?.[1] ?? ''] : m.f === '' || /memfd|deleted/.test(m.f) ? ['shared', find(shared, a)?.[1] ?? ''] : ['libc', m.f];
  return null;
}
const layerOf = (f) => { let m;
  if (!f) return 'other';
  if ((m = /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(f))) { const p = m[1];
    if (/^@nestjs/.test(p)) return 'nest: ' + p;
    if (/^(express|router|path-to-regexp|body-parser|raw-body|serve-static|finalhandler|qs|etag|fresh|content-type|content-disposition|type-is|media-typer|mime-types|mime-db|accepts|negotiator|parseurl|encodeurl|escape-html|send|vary|cors|on-finished|ee-first|statuses|http-errors|depd|debug|bytes|iconv-lite|unpipe|proxy-addr|forwarded|ipaddr.js|range-parser|cookie|cookie-signature|merge-descriptors|once|wrappy|inherits|setprototypeof|toidentifier)$/.test(p)) return 'express: ' + (p === 'express' || p === 'router' || p === 'body-parser' ? p : 'its small packages');
    return p; }
  if (/^node:/.test(f)) { const n = f.slice(5);
    if (/http|_http/.test(n)) return 'node: http';
    if (/net|loop|epoll|stream_base|socket/.test(n)) return 'node: net, loop'; if (/stream/.test(n)) return 'node: streams'; if (/events/.test(n)) return 'node: events'; if (/timer|task|tick/.test(n)) return 'node: timers, ticks'; return 'node: other'; }
  return /third_party\/apps|^file:/.test(f) ? 'the application itself' : 'other ' + f; };
const isGc = (s) => /gc|collect|sweep|mark|scaveng|heap::|Evacuat|MarkCompact|free_/i.test(s);
const n = T.length / 128 | 0, L = new Map(), fns = new Map(), rate = +read(name + '.rate'); let idle = 0, busy = 0;
const all = new Map(), wait = new Set([7, 271, 232, 281, 219, 441]);
for (let i = 0; i < n; i++) {
  const o = i * 128, pc = Number(T[o]), sys = Number(BigInt.asIntN(64, T[o + 1])); if (wait.has(sys)) { idle++; continue; } busy++;
  const w = what(pc) ?? ['?', '']; let js = w[0] === 'js' ? w : null, gc = w[0] === 'nat' && isGc(w[1]);
  if (!js) for (let j = 2; j < 128; j++) { const a = Number(T[o + j]); if (a < 0x10000) continue; const q = what(a - 1); if (q?.[0] === 'js') { js = q; break; } if (q?.[0] === 'nat' && isGc(q[1]) && j < 40) gc ||= /gc\b|Heap::CollectGarbage|Scavenge/i.test(q[1]); }
  const col = sys >= 0 && sys < 1000 && w[0] !== 'js' ? 'system' : gc ? 'collector' : w[0] === 'js' ? 'own' : w[0] === 'shared' ? 'shared' : 'native';
  if (w[0] !== 'js' && !(sys >= 0 && sys < 1000)) { const k = 'SHARED ' + w[0] + ' ' + w[1].replace(/^exit .*? at \d+ of .*/, 'exits').replace(/blood\$(bode_bode\.)?/g, '').replace(/(_[0-9a-f]{16,})?\$[0-9a-f]{20,}/g, ''); all.set(k, (all.get(k) ?? 0) + 1); }
  if (col === 'system') js = null;
  const l = col === 'system' ? 'system calls' : js ? layerOf(js[2]) : 'no JavaScript';
  let r = L.get(l); if (!r) L.set(l, r = {}); r[col] = (r[col] ?? 0) + 1; r.all = (r.all ?? 0) + 1;
  if (js && (!only || l.includes(only))) { const k = `${js[1]} ${js[2].replace(/.*node_modules\//, '')}`; let g = fns.get(k); if (!g) fns.set(k, g = {}); g[col] = (g[col] ?? 0) + 1; g.all = (g.all ?? 0) + 1; }
}
const us = 1e6 / rate / n, cols = ['all', 'own', 'shared', 'native', 'collector', 'system'], F = (x) => ((x ?? 0) * us).toFixed(2).padStart(10);
const tidy = (m) => Object.fromEntries([...m].map(([k, r]) => [k, Object.fromEntries(Object.entries(typeof r === 'number' ? { all: r } : r).map(([c, v]) => [c, v * us]))]));
if (process.env.JSON_OUT) { fs.writeFileSync(process.env.JSON_OUT, JSON.stringify({ rate, busy: busy * us, idle: idle / n, layers: tidy(L), functions: tidy(fns), shared: tidy(all) })); process.exit(); }
console.log(`${name}: ${n} samples, ${busy} at work, ${(busy * us).toFixed(1)} us a request, ${rate.toFixed(0)}/s`);
console.log(cols.map((c) => c.padStart(10)).join(''));
const tot = {}; for (const r of L.values()) for (const c of cols) tot[c] = (tot[c] ?? 0) + (r[c] ?? 0); console.log(cols.map((c) => F(tot[c])).join('') + '  sum');
if (!only) for (const [k, r] of [...L].sort((a, b) => a[0] < b[0] ? -1 : 1)) console.log(cols.map((c) => F(r[c])).join('') + '  ' + k);
else for (const [k, r] of [...fns].sort((a, b) => b[1].all - a[1].all).slice(0, +(process.env.ROWS ?? 40))) console.log(cols.map((c) => F(r[c])).join('') + '  ' + k.slice(0, 110));

if (process.env.SHARED) for (const [k, v] of [...all].sort((a, b) => b[1] - a[1]).slice(0, +process.env.SHARED)) console.log(F(v) + '  ' + k.slice(7, 100));
