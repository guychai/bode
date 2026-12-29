#!/usr/bin/env node
// BigInts of many sizes: bode and Node have to give the same for division, texts, parsing and the other operations.
//
//   node tools/bigintfuzz.mjs [--count N] [--seed N] [--bits N] [--bin PATH] [--node PATH] [--show N]
//
// --count  how many pairs of numbers (default 3000)
// --bits   the largest size (default 200000); small sizes are as likely as large ones
//
// Half of the numbers have long runs of zeros or ones, or lie beside a power or a multiple of the other one: there a quotient that is guessed goes wrong.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const args = process.argv.slice(2), option = (name, value) => { const i = args.indexOf(name); return i === -1 ? value : args[i + 1]; };
const count = Number(option('--count', 3000)), seed = Number(option('--seed', 1)), most = Number(option('--bits', 200000)), show = Number(option('--show', 10));

function* results() {
  let s = Math.imul(seed, 0x9E3779B1) | 0;
  const bits = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; };
  const below = (n) => bits() % n;
  const size = () => 1 + Math.floor(most ** ((1 + below(1000)) / 1000));
  const any = (n) => {
    const runs = below(4) === 0;
    let hex = '0x', full = false;
    for (let i = 0; i < n; i += 32) { if (runs && below(5) === 0) full = !full; hex += (runs && below(12) !== 0 ? (full ? 0xFFFFFFFF : 0) : bits()).toString(16).padStart(8, '0'); }
    return BigInt(hex) >> BigInt((32 - n % 32) % 32);
  };
  const pair = () => {
    let b = any(size()) + 1n, a = any(size());
    switch (below(6)) {
      case 0: a = a * b + BigInt(below(5) - 2); break;
      case 1: a = a * b - 1n; break;
      case 2: b = (1n << BigInt(size())) + BigInt(below(5) - 2); break;
      case 3: a = b * b - BigInt(below(3)); break;
    }
    if (b === 0n) b = 1n;
    return [below(3) === 0 ? -a : a, below(3) === 0 ? -b : b];
  };
  const short = (x) => { const t = typeof x === 'bigint' ? x.toString(16) : String(x); return t.length < 60 ? t : `${t.length}:${createHash('sha1').update(t).digest('hex')}`; };
  for (let i = 0; i < count; i++) {
    const [a, b] = pair(), radix = 2 + below(35), n = below(most) + 1, text = a.toString();
    const got = { '/': a / b, '%': a % b, '*': a * b, '+': a + b, '-': a - b, '&': a & b, '|': a | b, '^': a ^ b, '<<': a << BigInt(n % 5000), '>>': a >> BigInt(n), 'toString': text, [`toString(${radix})`]: a.toString(radix), 'BigInt': BigInt(text), 'literal': i % 10 === 0 ? (0, eval)(`${text}n`) : 0n, 'asIntN': BigInt.asIntN(n, a), 'asUintN': BigInt.asUintN(n, a), 'Number': Number(a), '**': (a % 1000003n) ** BigInt(n % 300), '<': `${a < b} ${a == b}` };
    for (const [name, x] of Object.entries(got)) yield `${i} ${name} of ${a.toString(2).length} and ${b.toString(2).length} bits: ${short(x)}`;
  }
  // around the sizes that are kept in another way
  const cells = new BigInt64Array(2), unsigned = new BigUint64Array(cells.buffer);
  const edge = () => { const x = (1n << BigInt(below(5) ? 58 + below(12) : below(130))) + BigInt(below(7) - 3); return below(2) ? -x : below(4) ? x : BigInt(below(9)); };
  for (let i = 0; i < count * 4; i++) {
    const a = edge(), b = edge(), n = below(132), by = BigInt(below(140) - 70);
    cells[0] = a;
    unsigned[1] = b;
    let up = a, down = a;
    up++;
    down--;
    const tried = (f) => { try { return f(); } catch (e) { return `${e.name}: ${e.message}`; } };
    const got = { '+': a + b, '-': a - b, '*': a * b, '/': tried(() => a / b), '%': tried(() => a % b), '&': a & b, '|': a | b, '^': a ^ b, '<<': a << by, '>>': a >> by, '**': a ** BigInt(below(4)),
      'neg': -a, '~': ~a, '++': up, '--': down, '<': a < b, '<=': a <= b, '==': a === b, '== +0n': a === BigInt(a.toString()), 'as double': Number(a), '< number': a < Number(b), '== number': a == Number(a),
      'truth': !a, 'key': new Map([[a, 1]]).get(BigInt(a.toString())), 'asIntN': BigInt.asIntN(n, a), 'asUintN': BigInt.asUintN(n, a), 'cells': `${cells} ${unsigned}`, 'text': a.toString(16) };
    for (const [name, x] of Object.entries(got)) yield `edge ${i} ${name} of ${a} and ${b}, ${n} bits, ${by}: ${short(x)}`;
  }
}

if (args.includes('--results')) {
  let out = '';
  for (const line of results()) { out += `${line}\n`; if (out.length > 1e6) { process.stdout.write(out); out = ''; } }
  process.stdout.write(out);
} else {
  const own = fileURLToPath(import.meta.url), bode = path.resolve(option('--bin', './bode'));
  const [right, got] = [option('--node', process.execPath), bode].map((bin) => {
    const from = performance.now(), r = spawnSync(bin, [own, ...args, '--results'], { encoding: 'utf8', maxBuffer: 2 ** 30, stdio: ['ignore', 'pipe', 'inherit'] });
    console.log(`${path.basename(bin)}: ${((performance.now() - from) / 1000).toFixed(1)} s${r.status === 0 ? '' : `, ended with ${r.signal ?? r.status}`}`);
    return { ...r, lines: r.stdout.split('\n') };
  });
  const bad = right.lines.flatMap((line, i) => (line === got.lines[i] ? [] : [`${line}\n  bode: ${got.lines[i]}`]));
  for (const line of bad.slice(0, show)) console.log(line);
  console.log(`${right.lines.length - 1} results, ${bad.length} differ (--seed ${seed})`);
  process.exitCode = bad.length > 0 || right.status !== 0 || got.status !== 0 ? 1 : 0;
}
