#!/usr/bin/env node
// Random WebAssembly modules: bode's interpreter, its machine code and Node have to agree in every result, trap, stack trace,
// and in what is in memories, tables and globals afterwards.
//
//   node tools/wasmfuzz.mjs [--count N] [--seed N] [--bin PATH] [--node PATH] [--jobs N] [--seconds N] [--show N] [--case SEED] [--keep DIR]
//
// --count  how many modules (default 1000), in batches of 25
// --seconds  begins no batch after that time (default 50)
// --case   runs the module of one seed, makes it as small as still shows a difference, says what every engine does, and writes it to --keep
//
// Machine code is tried several ways: when functions got warm, for every function at once, and in addition leaving it after a few instructions
// all the time, with loops that look at a time limit (BODE_JIT=always,count). A last time there is so little memory for code that it is
// dropped all the time. The bits of a NaN are the processor's affair, so one half of the
// modules makes all NaNs the same; the other half is only compared among bode's own, bit by bit but for one thing: the sign of a NaN that arithmetic
// gives. The specification leaves it open there (it may be that of either operand, and the interpreter may add them the other way round), so it is taken
// away right after such an instruction. Where the specification fixes it, as for neg, abs, copysign, reinterpret, pmin, pmax, loads and lanes, it stays and is compared.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { expectJit } from './jit_check.mjs';

const self = fileURLToPath(import.meta.url), root = path.resolve(path.dirname(self), '..');
const BATCH = 25;

// ---------------------------------------------------------------- bytes

const I32 = 0x7f, I64 = 0x7e, F32 = 0x7d, F64 = 0x7c, V128 = 0x7b, FUNCREF = 0x70;
// references to a struct and to an array, by the numbers of these types
const STRUCT = 0x103, ARRAY = 0x104, BYTES = 0x106, ANY = 0x6e, RECORD = 3, LARGER = 5, isRef = (t) => t > 0xff || t === FUNCREF || t === ANY;
const typeBytes = (t) => (t > 0xff ? [0x63, t & 0xff] : [t]);
const uns = (n) => { const o = []; n = BigInt(n); do { let b = Number(n & 127n); n >>= 7n; if (n) b |= 128; o.push(b); } while (n); return o; };
const sig = (n) => { const o = []; n = BigInt(n); for (;;) { const b = Number(n & 127n); n >>= 7n; if (n === 0n && !(b & 64) || n === -1n && b & 64) { o.push(b); return o; } o.push(b | 128); } };
const vec = (a) => [...uns(a.length), ...a.flat()];
const section = (id, b) => [id, ...uns(b.length), ...b];
const text = (s) => [...uns(s.length), ...Buffer.from(s, 'latin1')];
const bits = (n, size) => { const o = []; for (let i = 0; i < size; i++) { o.push(Number(BigInt(n) >> BigInt(i * 8) & 255n)); } return o; };

// ---------------------------------------------------------------- making modules

function random(seed) {
  let s = (seed * 2654435761 + 12345) >>> 0;
  const next = () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; };
  const below = (n) => next() % n;
  return { next, below, pick: (a) => a[below(a.length)], chance: (p) => below(1000) < p * 1000 };
}

const INTS = [0, 1, -1, 2, 3, 4, 5, 7, 8, 9, 15, 16, 31, 32, 33, 63, 64, 100, 127, 128, 255, 256, 1000, 32767, 32768, -32768, -32769, 65535, 65536, 131072, 0x7fffffff, -0x80000000, -2, 0x12345678, 0x55555555, 46341];
const LONGS = [0x7fffffffffffffffn, -0x8000000000000000n, 0xffffffffn, 0x100000000n, 0x80000000n, -0x80000001n, 0x0123456789abcdefn, 0x5555555555555555n, 1n << 53n, (1n << 63n) - 512n];
const F64S = [0x0n, 0x8000000000000000n, 0x3ff0000000000000n, 0xbff0000000000000n, 0x3fe0000000000000n, 0x3fdfffffffffffffn, 0x7ff0000000000000n, 0xfff0000000000000n, 0x7ff8000000000000n, 0x1n, 0x7fefffffffffffffn, 0x41dfffffffc00000n, 0x41e0000000000000n,
  0xc1e0000000000000n, 0xc1e0000000200000n, 0x41efffffffe00000n, 0x41f0000000000000n, 0x43e0000000000000n, 0xc3e0000000000000n, 0x43f0000000000000n, 0xbfeccccccccccccdn, 0x4059000000000000n, 0x4004000000000000n, 0xc00c000000000000n, 0x3ff8000000000000n, 0x433fffffffffffffn];
const F32S = [0x0, 0x80000000, 0x3f800000, 0xbf800000, 0x3f000000, 0x7f800000, 0xff800000, 0x7fc00000, 0x1, 0x7f7fffff, 0x4f000000, 0xcf000000, 0x4effffff, 0x4f800000, 0x4f7fffff, 0x5f000000, 0xdf000000, 0x5f800000, 0x40200000, 0xc0600000, 0x3fc00000, 0x42c80000, 0xbf666666];

// Vector instructions by what they take: v; v v; v v v; v and a shift; v giving i32.
const span = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const SIMD1 = [77, 94, 95, 96, 97, 98, ...span(103, 106), 116, 117, 122, ...span(124, 129), ...span(135, 138), 148, 160, 161, ...span(167, 170), 192, 193, ...span(199, 202), 224, 225, 227, 236, 237, 239, ...span(248, 255)];
const SIMD2 = [14, ...span(35, 76), ...span(78, 81), 101, 102, ...span(110, 115), ...span(118, 121), 123, 130, 133, 134, ...span(142, 147), ...span(149, 153), ...span(155, 159), 174, 177, ...span(181, 186), ...span(188, 191), 206, 209, ...span(213, 223), ...span(228, 235), ...span(240, 247)];
const SHIFTS = [...span(107, 109), ...span(139, 141), ...span(171, 173), ...span(203, 205)], TESTS = [83, 99, 100, 131, 132, 163, 164, 195, 196];
const SINGLES = new Set([94, ...span(103, 106), 224, 225, 227, ...span(228, 235), 250, 251]), DOUBLES = new Set([95, 116, 117, 122, 148, 236, 237, 239, ...span(240, 247), 254, 255]);
// abs, neg, pmin and pmax, whose results have fixed bits
const FIXED = new Set([224, 225, 234, 235, 236, 237, 246, 247]);

const PAGE = 65536;

/** Makes the module of a seed: its parts, which `encode` puts together, so that parts can be left out again. */
function make(seed) {
  const r = random(seed);
  const same = seed % 2 === 0, vectors = r.chance(0.4), more = r.chance(0.35), wide = r.chance(0.5), throws = r.chance(0.4), wild = r.pick([0, 0.001, 0.002, 0.004, 0.03]), objects = r.chance(0.3), atomics = r.chance(0.3), long = r.chance(0.2);
  // a struct of i32, f64, i8, i64, an array of i32, a struct with one field more than the first, an array of i8
  const types = [[[I32], []], [[], []], [[I32, I32], [I32]], ['struct', '', [0x50, 0, 0x5f, 4, I32, 1, F64, 1, 0x78, 1, I64, 1]], ['array', '', [0x5e, I32, 1]], ['larger', '', [0x50, 1, 3, 0x5f, 5, I32, 1, F64, 1, 0x78, 1, I64, 1, F32, 1]], ['bytes', '', [0x5e, 0x78, 1]]];
  const valueType = () => (vectors && r.chance(0.12) ? V128 : objects && r.chance(0.12) ? r.pick([STRUCT, ARRAY, BYTES, ANY]) : r.pick([I32, I32, I32, I64, I64, F32, F64, F64]));
  const typeAt = (params, results) => { const k = types.findIndex(([p, q]) => `${p}|${q}` === `${params}|${results}`); return k >= 0 ? k : types.push([params, results]) - 1; };
  const some = (n, f) => Array.from({ length: n }, f);
  // 0 log, 1 back into the module, 2 throws now and then
  const imports = [typeAt([I32, F64], []), typeAt([I32], [I32]), typeAt([I32], [I32])];
  const count = 3 + r.below(6), shared = [typeAt([I32], [I32]), typeAt([F64, I32], [F64]), typeAt([I64], [I64]), typeAt([I32, I64, F32], [I32])];
  const funcs = some(count, () => ({
    type: r.chance(0.4) ? r.pick(shared) : typeAt(some(r.below(r.chance(0.1) ? 9 : 5), valueType), some(r.pick([0, 1, 1, 1, 1, 1, 2, 3]), valueType)), locals: some(r.below(r.chance(0.2) ? 24 : 9), valueType), body: [], end: [] }));
  // the first counts what is left to do
  const globals = [I32, I32, I64, F32, F64, ...(vectors ? [V128] : [])], table = 8;
  const imported = imports.length, tag = typeAt([I32, F64], []);

  function body(f) {
    const [params, results] = types[f.type], locals = [...params, ...f.locals];
    const scratch = new Map();
    const temp = (t) => { if (!scratch.has(t)) { scratch.set(t, locals.length); locals.push(t); f.locals.push(t); } return scratch.get(t); };
    const mine = locals.length;
    const counters = [], labels = [];
    const ofType = (t) => { const a = []; for (let i = 0; i < mine; i++) if (locals[i] === t) a.push(i); return a; };
    let budget = 60 + r.below(200);

    /** All NaNs become the usual one, or, where only bode's own are compared, one without a sign after `arithmetic`. */
    const settle = (t, arithmetic = false) => {
      if (!same && !arithmetic) return [];
      const x = temp(t), get = [0x20, ...uns(x)], tee = [0x22, ...uns(x)];
      if (!same) return [...tee, ...get, t === F32 ? 0x8b : 0x99, ...get, ...get, t === F32 ? 0x5b : 0x61, 0x1b];
      if (t === F32) return [...tee, 0x43, ...bits(0x7fc00000, 4), ...get, ...get, 0x5b, 0x1b].flat();
      return [...tee, 0x44, ...bits(0x7ff8000000000000n, 8), ...get, ...get, 0x61, 0x1b].flat();
    };
    const settleLanes = (op) => {
      if (!SINGLES.has(op) && !DOUBLES.has(op) || !same && FIXED.has(op)) return [];
      const x = temp(V128), get = [0x20, ...uns(x)], one = SINGLES.has(op);
      if (!same) return [0x22, ...uns(x), ...get, 0xfd, ...uns(one ? 224 : 236), ...get, ...get, 0xfd, one ? 65 : 71, 0xfd, 82];
      return [0x22, ...uns(x), 0xfd, 12, ...bits(one ? 0x7fc000007fc000007fc000007fc00000n : 0x7ff80000000000007ff8000000000000n, 16), ...get, ...get, 0xfd, one ? 65 : 71, 0xfd, 82];
    };
    // (the operands of bitselect are taken where the mask has ones, then zeros)
    const constant = (t) => {
      switch (t) {
        case I32: return [0x41, ...sig(r.chance(0.8) ? r.pick(INTS) : r.next() | 0)];
        case I64: return [0x42, ...sig(r.chance(0.5) ? r.pick(INTS) : r.chance(0.7) ? r.pick(LONGS) : BigInt.asIntN(64, BigInt(r.next()) << 32n | BigInt(r.next())))];
        case F32: return [0x43, ...bits(r.chance(0.8) ? r.pick(F32S) : same ? 0x3e000000 + r.below(0x3000000) : r.next(), 4)];
        case F64: return [0x44, ...bits(r.chance(0.8) ? r.pick(F64S) : same ? 0x3fe0000000000000n + BigInt(r.next()) : BigInt(r.next()) << 32n | BigInt(r.next()), 8)];
        case V128: return [0xfd, 12, ...(r.chance(0.5) ? some(16, () => r.below(256)) : [...bits(r.pick(F64S), 8), ...bits(r.pick(LONGS), 8)])];
        case STRUCT: case ARRAY: case BYTES: case ANY: return [0xd0, t & 0xff];
        default: return r.chance(0.3) ? [0xd0, FUNCREF] : [0xd2, ...uns(imported + r.below(count))];
      }
    };
    const leaf = (t) => {
      const mine = ofType(t), k = r.below(10);
      if (k < 6 && mine.length) return [0x20, ...uns(r.pick(mine))];
      if (t === I32 && counters.length && k < 8) return [0x20, ...uns(r.pick(counters))];
      const g = globals.indexOf(t, 1);
      if (k === 8 && g > 0) return [0x23, ...uns(g)];
      return constant(t);
    };
    /** An address, mostly one inside; and flags, memory and offset of the instruction. */
    const place = (d, size) => {
      const second = more && r.chance(0.25), t = (second ? wide : long) ? I64 : I32;
      const align = r.below(Math.log2(size) + 1);
      const offset = !r.chance(wild) ? r.below(r.chance(0.7) ? 64 : PAGE / 2) : r.chance(0.6) ? r.pick([0x7ffffff8, 0x7fffffff, 0xffffffff, 0x80000000, 0xfffffff0]) : t === I64 ? r.pick([0xffffffffffffffffn, 0x7fffffffffffffffn, 0xfffffffffffffff0n]) : PAGE - r.below(20);
      let at = value(t, d + 1);
      if (!r.chance(wild)) at = [...at, ...(t === I32 ? [0x41, ...sig(r.pick([0xfff, 0x7fff, 0xff, 0xfff8]))] : [0x42, ...sig(r.pick([0xfff, 0x7fff, 0xff]))]), t === I32 ? 0x71 : 0x83];
      return [at, second ? [align | 0x40, 1, ...uns(offset)] : [align, ...uns(offset)]];
    };
    const load = (t, d) => {
      if (t === V128) {
        const [op, size] = r.pick([[0, 16], [0, 16], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [6, 8], [7, 1], [8, 2], [9, 4], [10, 8], [92, 4], [93, 8], [84, 1], [85, 2], [86, 4], [87, 8]]);
        const [at, m] = place(d, size);
        if (op >= 84 && op <= 87) return [...at, ...value(V128, d + 1), 0xfd, op, ...m, r.below(16 / size)];
        return [...at, 0xfd, op, ...m];
      }
      const [op, size] = r.pick({ [I32]: [[0x28, 4], [0x28, 4], [0x2c, 1], [0x2d, 1], [0x2e, 2], [0x2f, 2]], [I64]: [[0x29, 8], [0x29, 8], [0x30, 1], [0x31, 1], [0x32, 2], [0x33, 2], [0x34, 4], [0x35, 4]], [F32]: [[0x2a, 4]], [F64]: [[0x2b, 8]] }[t]);
      const [at, m] = place(d, size);
      return [...at, op, ...m, ...(t === F32 || t === F64 ? settle(t) : [])];
    };
    const store = (d) => {
      if (vectors && r.chance(0.2)) {
        const [op, size] = r.pick([[11, 16], [11, 16], [88, 1], [89, 2], [90, 4], [91, 8]]), [at, m] = place(d, size);
        return [...at, ...value(V128, d + 1), 0xfd, op, ...m, ...(op === 11 ? [] : [r.below(16 / size)])];
      }
      const [op, size, t] = r.pick([[0x36, 4, I32], [0x36, 4, I32], [0x37, 8, I64], [0x38, 4, F32], [0x39, 8, F64], [0x3a, 1, I32], [0x3b, 2, I32], [0x3c, 1, I64], [0x3d, 2, I64], [0x3e, 4, I64]]);
      const [at, m] = place(d, size);
      return [...at, ...value(t, d + 1), op, ...m];
    };
    /** A reference that is mostly not null. */
    const solid = (t, d) => {
      const x = temp(t);
      return r.chance(wild) ? value(t, d + 1) : [...value(t, d + 1), 0x22, ...uns(x), 0xd1, 0x04, ...typeBytes(t), ...inside(t, () => fresh(t, d + 1)), 0x05, 0x20, ...uns(x), 0x0b];
    };
    const fresh = (t, d) => {
      const v = (u) => value(u, d + 1);
      if (t === ANY) return r.chance(0.3) ? [...v(I32), 0xfb, 28] : fresh(r.pick([STRUCT, ARRAY, BYTES]), d + 1);
      if (r.chance(0.2)) {
        // out of a value that may be anything
        const x = temp(ANY), to = t === STRUCT ? r.pick([RECORD, LARGER]) : t & 0xff;
        return r.chance(wild) ? [...v(ANY), 0xfb, 22, to] : [...v(ANY), 0x22, ...uns(x), 0xfb, 20 + r.below(2), to, 0x04, ...typeBytes(t), 0x20, ...uns(x), 0xfb, 23, to, 0x05, ...inside(t, () => fresh(t, d + 1)), 0x0b];
      }
      if (t === STRUCT && r.chance(0.3)) return [...v(I32), ...v(F64), ...v(I32), ...v(I64), ...v(F32), 0xfb, 0, LARGER];
      if (t === STRUCT) return r.chance(0.2) ? [0xfb, 1, RECORD] : [...v(I32), ...v(F64), ...v(I32), ...v(I64), 0xfb, 0, RECORD];
      const length = [...v(I32), 0x41, 31, 0x71];
      return r.chance(0.3) ? [...v(I32), ...v(I32), ...v(I32), 0xfb, 8, t & 0xff, 3] : r.chance(0.3) ? [...length, 0xfb, 7, t & 0xff] : [...v(I32), ...length, 0xfb, 6, t & 0xff];
    };
    /** An array, which stays in a local variable, and the index of one of its elements if it has any. */
    const element = (t, d) => { const x = temp(t), n = temp(I32); return [...value(I32, d + 1), ...solid(t, d), 0x22, ...uns(x), 0xfb, 15, 0x21, ...uns(n), ...(r.chance(wild) ? [] : [0x20, ...uns(n), 0x41, 1, 0x20, ...uns(n), 0x1b, 0x70]), 0x21, ...uns(n), 0x20, ...uns(x), 0x20, ...uns(n)]; };
    const args = (type, d) => types[type][0].flatMap((t) => value(t, d + 1));
    /** A call of something whose results are `want`, or any if that is undefined; null if there is none. The type comes with it. */
    const call = (want, d) => {
      const fits = (t) => want === undefined || `${types[t][1]}` === `${want}`;
      const all = [...imports, ...funcs.map((x) => x.type)], own = funcs.indexOf(f) + imported;
      // mostly of one that comes later, so that not everything is recursion
      const k = r.chance(0.15) ? r.below(all.length) : r.chance(0.2) ? r.below(imported) : own + 1 + r.below(count);
      for (let i = 0; i < all.length; i++) {
        const j = (k + i) % all.length;
        if (!fits(all[j]) || j >= imported && j <= own && !r.chance(0.1)) continue;
        if (j >= imported && r.chance(0.35)) {
          const slot = r.chance(0.96) ? [0x41, ...uns((j - imported) % table)] : [...value(I32, d + 1), 0x41, 7, 0x71];
          return r.chance(0.15) ? [[...args(all[j], d), ...slot, 0x25, 0, 0xfb, 23, ...sig(all[j]), 0x14, ...uns(all[j])], all[j]] : [[...args(all[j], d), ...slot, 0x11, ...uns(all[j]), 0], all[j]];
        }
        return [[...args(all[j], d), 0x10, ...uns(j)], all[j]];
      }
      return null;
    };
    const divide = (t, d) => {
      const [first, or] = t === I32 ? [0x6d, 0x72] : [0x7f, 0x84];
      return [...value(t, d + 1), ...value(t, d + 1), ...(r.chance(0.03) ? [] : [...(t === I32 ? [0x41] : [0x42]), r.pick([1, 3, 2, 8]), or]), first + r.below(4)];
    };
    const blockOf = (t) => (t === undefined ? [0x40] : [t]);
    const inside = (label, f) => { labels.push(label); const x = f(); labels.pop(); return x; };

    /** Code that leaves a value of type `t`. */
    const value = (t, d) => {
      budget--;
      if (d > 5 || budget < 0 || r.chance(0.22)) return leaf(t);
      const v = (u) => value(u, d + 1);
      const k = r.below(100);
      if (k < 5) return [...v(t), ...v(t), ...v(I32), ...(isRef(t) ? [0x1c, 1, ...typeBytes(t)] : [0x1b])];
      if (k < 9) return [...v(I32), 0x04, ...typeBytes(t), ...inside(t, () => v(t)), 0x05, ...inside(t, () => v(t)), 0x0b];
      if (k < 12) return [0x02, ...typeBytes(t), ...inside(t, () => [...v(t), ...v(I32), 0x0d, 0, 0x1a, ...v(t)]), 0x0b];
      if (k < 15) { const mine = ofType(t); if (mine.length) return [...v(t), 0x22, ...uns(r.pick(mine))]; }
      if (k < 21) { const c = call([t], d); if (c) return c[0]; }
      if (k < 34 && !isRef(t)) return load(t, d);
      if (objects && k < 42) {
        if (t === F64) return [...solid(STRUCT, d), 0xfb, 2, RECORD, 1, ...settle(t)];
        if (t === I64) return [...solid(STRUCT, d), 0xfb, 2, RECORD, 3];
        if (t === I32) {
          switch (r.below(9)) {
            case 0: case 1: return [...solid(STRUCT, d), 0xfb, 2, RECORD, 0];
            case 2: return [...solid(STRUCT, d), 0xfb, 3 + r.below(2), RECORD, 2];
            case 3: return r.chance(0.5) ? [...element(ARRAY, d), 0xfb, 11, ARRAY & 0xff] : [...element(BYTES, d), 0xfb, 12 + r.below(2), BYTES & 0xff];
            case 4: return [...solid(r.pick([ARRAY, BYTES]), d), 0xfb, 15];
            case 5: return [...v(r.pick([STRUCT, ARRAY])), 0xd1];
            case 6: return [...v(ANY), 0xfb, 20 + r.below(2), r.pick([RECORD, ARRAY & 0xff, BYTES & 0xff, LARGER])];
            case 7: { const x = temp(ANY); return [...v(ANY), 0x22, ...uns(x), 0xfb, 20, 0x6c, 0x04, I32, 0x20, ...uns(x), 0xfb, 22, 0x6c, 0xfb, 29 + r.below(2), 0x05, ...inside(I32, () => v(I32)), 0x0b]; }
            default: return [...v(STRUCT), ...v(r.pick([STRUCT, ARRAY])), 0xd3];
          }
        }
      }
      if (atomics && k < 46 && (t === I32 || t === I64)) {
        const [op, size] = r.pick(t === I32 ? [[0, 4], [2, 1], [3, 2]] : [[1, 8], [4, 1], [5, 2], [6, 4]]);
        const at = [...v(I32), 0x41, ...sig(r.chance(wild) ? 0xfff : 0xff0), 0x71, ...(long ? [0xad] : [])], m = [Math.log2(size), ...uns(r.below(100) * 8)];
        if (r.chance(0.3)) return [...at, 0xfe, 0x10 + op, ...m];
        if (r.chance(0.2)) {
          // V8 only looks at the lower bits of an expected value that is too large, the specification's suite wants all of them
          const fits = size === (t === I32 ? 4 : 8) ? [] : [t === I32 ? 0x41 : 0x42, ...sig(2 ** (size * 8) - 1), t === I32 ? 0x71 : 0x83];
          return [...at, ...v(t), ...fits, ...v(t), 0xfe, 0x48 + op, ...m];
        }
        return [...at, ...v(t), 0xfe, 0x1e + r.below(6) * 7 + op, ...m];
      }
      switch (t) {
        case I32:
          switch (r.below(vectors ? 12 : 10)) {
            case 0: case 1: case 2: return [...v(I32), ...v(I32), r.pick([0x6a, 0x6b, 0x6c, 0x71, 0x72, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78])];
            case 3: return [...v(I32), ...constant(I32), r.pick([0x6a, 0x6b, 0x6c, 0x71, 0x72, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x4b, 0x4c, 0x4d, 0x4e, 0x4f])];
            case 4: return [...v(I32), ...v(I32), 0x46 + r.below(10)];
            case 5: return [...v(I64), ...(r.chance(0.3) ? constant(I64) : v(I64)), 0x51 + r.below(10)];
            case 6: return r.chance(0.5) ? [...v(F32), ...v(F32), 0x5b + r.below(6)] : [...v(F64), ...v(F64), 0x61 + r.below(6)];
            case 7: return r.chance(0.5) ? [...v(I32), r.pick([0x45, 0x67, 0x68, 0x69, 0xc0, 0xc1])] : r.chance(0.4) ? [...v(I64), r.pick([0x50, 0xa7])] : r.chance(0.6) ? divide(I32, d) : more && r.chance(0.3) && !wide ? [0x3f, 1] : [0x3f, 0, ...(long ? [0xa7] : [])];
            case 8: return r.chance(0.05) ? (r.chance(0.5) ? [...v(F32), 0xa8 + r.below(2)] : [...v(F64), 0xaa + r.below(2)]) : r.chance(0.5) ? [...v(F32), 0xfc, r.below(2)] : [...v(F64), 0xfc, 2 + r.below(2)];
            case 9: return r.chance(0.6) ? [...v(F32), 0xbc] : [...v(FUNCREF), 0xd1];
            case 10: return [...v(V128), 0xfd, ...uns(r.pick(TESTS))];
            default: { const [op, n] = r.pick([[21, 16], [22, 16], [24, 8], [25, 8], [27, 4]]); return [...v(V128), 0xfd, op, r.below(n)]; }
          }
        case I64:
          switch (r.below(vectors ? 9 : 8)) {
            case 0: case 1: case 2: return [...v(I64), ...v(I64), r.pick([0x7c, 0x7d, 0x7e, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a])];
            case 3: return [...v(I64), ...constant(I64), r.pick([0x7c, 0x7d, 0x7e, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a])];
            case 4: return [...v(I32), 0xac + r.below(2)];
            case 5: return r.chance(0.5) ? [...v(I64), r.pick([0x79, 0x7a, 0x7b, 0xc2, 0xc3, 0xc4])] : divide(I64, d);
            case 6: return r.chance(0.05) ? (r.chance(0.5) ? [...v(F32), 0xae + r.below(2)] : [...v(F64), 0xb0 + r.below(2)]) : r.chance(0.5) ? [...v(F32), 0xfc, 4 + r.below(2)] : [...v(F64), 0xfc, 6 + r.below(2)];
            case 7: return [...v(F64), 0xbd];
            default: return [...v(V128), 0xfd, 29, r.below(2)];
          }
        case F32: case F64: {
          const s = t === F32;
          switch (r.below(vectors ? 9 : 8)) {
            case 0: case 1: case 2: { const a = v(t), b = r.chance(0.2) ? constant(t) : v(t), k = r.below(7); return [...a, ...b, (s ? 0x92 : 0xa0) + k, ...settle(t, k < 6)]; }
            case 3: { const a = v(t), k = r.below(7); return [...a, (s ? 0x8b : 0x99) + k, ...settle(t, k > 1)]; }
            case 4: return [...v(I32), (s ? 0xb2 : 0xb7) + r.below(2)];
            case 5: return [...v(I64), (s ? 0xb4 : 0xb9) + r.below(2)];
            case 6: return [...v(s ? F64 : F32), s ? 0xb6 : 0xbb, ...settle(t, true)];
            case 7: return [...v(s ? I32 : I64), s ? 0xbe : 0xbf, ...settle(t)];
            default: return [...v(V128), 0xfd, s ? 31 : 33, r.below(s ? 4 : 2), ...settle(t)];
          }
        }
        case V128:
          switch (r.below(9)) {
            case 0: case 1: { const op = r.pick(SIMD1); return [...v(V128), 0xfd, ...uns(op), ...settleLanes(op)]; }
            case 2: case 3: case 4: { const op = r.pick(SIMD2); return [...v(V128), ...v(V128), 0xfd, ...uns(op), ...settleLanes(op)]; }
            case 5: return [...v(V128), ...v(V128), ...v(V128), 0xfd, 82];
            case 6: return [...v(V128), ...v(I32), 0xfd, ...uns(r.pick(SHIFTS))];
            case 7: { const [op, u] = r.pick([[15, I32], [16, I32], [17, I32], [18, I64], [19, F32], [20, F64]]); return [...v(u), 0xfd, op]; }
            default: {
              if (r.chance(0.5)) return [...v(V128), ...v(V128), 0xfd, 13, ...some(16, () => r.below(32))];
              const [op, u, n] = r.pick([[23, I32, 16], [26, I32, 8], [28, I32, 4], [30, I64, 2], [32, F32, 4], [34, F64, 2]]);
              return [...v(V128), ...v(u), 0xfd, op, r.below(n)];
            }
          }
        case STRUCT: case ARRAY: case BYTES: case ANY: return fresh(t, d);
        default: return r.chance(0.5) ? [...v(I32), 0x41, 7, 0x71, 0x25, 0] : constant(t);
      }
    };
    /** Gives up when there was enough to do. */
    const pay = [0x23, 0, 0x41, 1, 0x6b, 0x24, 0, 0x23, 0, 0x41, 0, 0x48, 0x04, 0x40, ...(r.chance(0.05) ? [0x00] : [...results.flatMap((t) => (isRef(t) ? [0xd0, t & 0xff] : constant(t))), 0x0f]), 0x0b];
    const drop = (ts) => ts.toReversed().flatMap((t) => { const mine = ofType(t); return mine.length && r.chance(0.8) ? [0x21, ...uns(r.pick(mine))] : [0x1a]; });
    const statements = (d, n) => { const o = []; for (; n > 0; n--) o.push(...statement(d)); return o; };
    const statement = (d) => {
      budget--;
      const k = r.below(100), v = (t) => value(t, d + 1);
      if (d > 4 || budget < 0 || k < 28) {
        const i = r.below(Math.max(mine, 1));
        if (mine) return [...v(locals[i]), 0x21, ...uns(i)];
      }
      if (objects && k < 38) {
        if (r.chance(0.5)) { const [field, t] = r.pick([[0, I32], [1, F64], [2, I32], [3, I64]]); return [...solid(STRUCT, d), ...v(t), 0xfb, 5, RECORD, field]; }
        const t = r.pick([ARRAY, BYTES]);
        return [...element(t, d), ...v(I32), 0xfb, 14, t & 0xff];
      }
      if (k < 42) return store(d);
      if (k < 48) { const g = 1 + r.below(globals.length - 1); return [...v(globals[g]), 0x24, ...uns(g)]; }
      if (k < 58) return [...v(I32), 0x04, 0x40, ...inside(undefined, () => statements(d + 1, 1 + r.below(3))), ...(r.chance(0.5) ? [0x05, ...inside(undefined, () => statements(d + 1, 1 + r.below(3)))] : []), 0x0b];
      if (k < 72) {
        // a loop with a counter of its own, that no other statement writes
        const c = locals.length;
        locals.push(I32);
        f.locals.push(I32);
        const turns = r.chance(counters.length ? 0.04 : 0.2) ? 40 + r.below(100) : 1 + r.below(9);
        const o = [0x41, ...sig(turns), 0x21, ...uns(c), 0x02, 0x40];
        labels.push(undefined);
        labels.push(null);
        counters.push(c);
        o.push(0x03, 0x40, ...pay, ...statements(d + 1, 1 + r.below(4)));
        if (r.chance(0.4)) o.push(...v(I32), 0x0d, 1);
        o.push(...statements(d + 1, r.below(2)), 0x20, ...uns(c), 0x41, 1, 0x6b, 0x22, ...uns(c), 0x0d, 0, 0x0b, 0x0b);
        counters.pop();
        labels.pop();
        labels.pop();
        return o;
      }
      if (k < 77) {
        // out of one of the blocks around, not to the start of a loop
        const to = labels.map((l, i) => [l, labels.length - 1 - i]).filter(([l]) => l === undefined).map(([, i]) => i);
        if (to.length) {
          if (r.chance(0.5)) return [...v(I32), 0x0d, r.pick(to)];
          return [...v(I32), 0x04, 0x40, ...inside(undefined, () => [...v(I32), 0x0e, ...vec(some(r.below(5), () => [r.pick(to) + 1])), r.pick(to) + 1]), 0x0b];
        }
      }
      if (k < 84) { const c = call(undefined, d); return c ? [...c[0], ...drop(types[c[1]][1])] : []; }
      if (k < 86) return [...v(I32), 0x04, 0x40, ...inside(undefined, () => [...results.flatMap((t) => v(t)), 0x0f]), 0x0b];
      if (k < 88) {
        const c = funcs.findIndex((x) => `${types[x.type][1]}` === `${results}`);
        const again = [...v(I32), 0x04, 0x40, ...inside(undefined, () => (r.chance(0.5) ? [...args(funcs[c].type, d), 0x12, ...uns(imported + c)] : [...args(funcs[c].type, d), 0x41, c % table, 0x13, ...uns(funcs[c].type), 0])), 0x0b];
        return again;
      }
      if (k < 89) return [...v(I32), 0x41, 7, 0x71, ...(r.chance(0.8) ? [0xd2, ...uns(imported + r.below(count))] : v(FUNCREF)), 0x26, 0];
      if (k < 94) {
        const small = (n) => [...v(I32), 0x41, ...sig(n), 0x71], up = long ? [0xad] : [];
        switch (r.below(4)) {
          case 0: return [...small(0x7fff), ...up, ...v(I32), ...small(0xff), ...up, 0xfc, 11, 0];
          case 1: return [...small(0x7fff), ...up, ...small(0x7fff), ...up, ...small(0xff), ...up, 0xfc, 10, 0, 0];
          case 2: return [...small(0x7fff), ...up, ...small(15), ...small(7), 0xfc, 8, 0, 0];
          default: return r.chance(0.3) ? [...small(1), ...up, 0x40, 0, ...drop([long ? I64 : I32])] : [...small(0xffff), ...up, ...v(I32), ...v(I32), ...up, 0xfc, 11, 0];
        }
      }
      if (throws) {
        if (k < 97) {
          const mine = ofType(I32), o = drop([I32, F64]);
          // what is thrown inside lands behind the block
          const catches = r.chance(0.7) ? [[0, 0, 0]] : [[0, 0, 0], [2, 1]];
          return [0x02, 0x40, 0x02, ...sig(typeAt([], [I32, F64])), 0x1f, 0x40, ...vec(catches), ...inside(undefined, () => { labels.splice(-1, 0, null, null); const x = statements(d + 1, 1 + r.below(4)); labels.splice(-3, 2); return x; }), 0x0b, 0x0c, 1, 0x0b, ...o, 0x0b];
        }
        return [...v(I32), 0x04, 0x40, ...inside(undefined, () => [...v(I32), ...v(F64), 0x08, 0]), 0x0b];
      }
      return r.chance(wild) ? [...v(I32), 0x04, 0x40, 0x00, 0x0b] : [];
    };
    f.body.push(pay);
    for (let n = 2 + r.below(8); n > 0; n--) f.body.push(statement(0));
    budget = Math.max(budget, 30);
    f.end = results.flatMap((t) => value(t, 0));
  }
  funcs.forEach(body);

  const calls = [];
  const plain = funcs.map((f, i) => [f, i]).filter(([f]) => !types[f.type].flat().some((t) => t === V128 || t > 0xff || t === ANY));
  for (let n = plain.length ? 24 : 0; n > 0; n--) {
    const [f, i] = r.pick(plain);
    calls.push([i, types[f.type][0].map((t) => (t === I32 ? [t, r.chance(0.7) ? r.pick(INTS) : r.next() | 0] : t === I64 ? [t, `${r.chance(0.5) ? r.pick(INTS) : r.pick(LONGS)}`] : t === F32 ? [t, r.pick(F32S)] : [t, `${r.pick(F64S)}`]))]);
  }
  return { types, imports, funcs, globals, table, tag: throws ? tag : null, more, wide, long, vectors, same, calls };
}

function encode(m) {
  const n = m.funcs.length, zero = { [I32]: [0x41, 0], [I64]: [0x42, 0], [F32]: [0x43, 0, 0, 0, 0], [F64]: [0x44, 0, 0, 0, 0, 0, 0, 0, 0], [V128]: [0xfd, 12, ...Array(16).fill(0)] };
  const o = [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0];
  o.push(...section(1, vec(m.types.map(([p, q, raw]) => raw ?? [0x60, ...vec(p.map(typeBytes)), ...vec(q.map(typeBytes))]))));
  o.push(...section(2, vec(m.imports.map((t, i) => [...text('m'), ...text(`${i}`), 0, ...uns(t)]))));
  o.push(...section(3, vec(m.funcs.map((f) => uns(f.type)))));
  o.push(...section(4, vec([[FUNCREF, 1, m.table, m.table]])));
  o.push(...section(5, vec([[m.long ? 5 : 1, 1, 3], ...(m.more ? [[m.wide ? 5 : 1, 1, 2]] : [])])));
  if (m.tag !== null) o.push(...section(13, vec([[0, ...uns(m.tag)]])));
  o.push(...section(6, vec(m.globals.map((t) => [t, 1, ...zero[t], 0x0b]))));
  o.push(...section(7, vec([...m.funcs.map((_, i) => [...text(`f${i}`), 0, ...uns(m.imports.length + i)]), [...text('memory'), 2, 0], ...(m.more ? [[...text('second'), 2, 1]] : []), [...text('table'), 1, 0], ...m.globals.flatMap((t, i) => (t === V128 ? [] : [[...text(`g${i}`), 3, i]]))])));
  o.push(...section(9, vec([[0, 0x41, 0, 0x0b, ...vec(Array.from({ length: Math.min(n, m.table) }, (_, i) => uns(m.imports.length + i)))], [3, 0, ...vec(m.funcs.map((_, i) => uns(m.imports.length + i)))]])));
  o.push(...section(12, uns(1)));
  o.push(...section(10, vec(m.funcs.map((f) => { const b = [...vec(f.locals.map((t) => [1, ...typeBytes(t)])), ...f.body.flat(), ...f.end, 0x0b]; return [...uns(b.length), ...b]; }))));
  o.push(...section(11, vec([[1, ...vec(Array.from({ length: 32 }, (_, i) => [i * 37 & 255]))]])));
  return Buffer.from(o);
}

// ---------------------------------------------------------------- running them, in each engine

function run(list, timed) {
  const buffer = new DataView(new ArrayBuffer(8));
  const arg = ([t, v]) => {
    if (t === I32) return v;
    if (t === I64) return BigInt(v);
    if (t === F32) { buffer.setUint32(0, v); return buffer.getFloat32(0); }
    buffer.setBigUint64(0, BigInt(v));
    return buffer.getFloat64(0);
  };
  const show = (v) => (Array.isArray(v) ? `[${v.map(show)}]` : typeof v === 'bigint' ? `${v}n` : typeof v === 'function' ? `function ${v.name}` : Object.is(v, -0) ? '-0' : typeof v === 'number' && !Number.isInteger(v) && !Number.isNaN(v) && Number.isFinite(v) ? v.toPrecision(17) : String(v));
  const hash = (bytes) => { let h = 0x811c9dc5; const w = new Uint32Array(bytes); for (let i = 0; i < w.length; i++) if (w[i]) h = Math.imul(h ^ w[i] ^ i, 0x01000193); return h >>> 0; };
  Error.stackTraceLimit = 12;
  for (const [base64, calls] of list) {
    const out = [];
    let e, depth = 0, turns = 0;
    const note = (what, f) => {
      try { out.push(`${what} ${show(f())}`); } catch (x) {
        const places = `${x.stack}`.match(/wasm-function\[\d+\]:0x[0-9a-f]+/g) ?? [];
        out.push(`${what} ${x instanceof WebAssembly.Exception ? 'an exception' : `${x.name}: ${x.message}`} ${places.map((p) => p.slice(14)).join(' ')}`);
      }
    };
    const imports = { m: {
      0: (a, b) => { if (out.length < 400) out.push(`log ${a} ${show(b)}`); },
      1: (a) => {
        if (depth > 3 || ++turns > 40) return a ^ 5;
        depth++;
        try { const c = calls[(a >>> 0) % calls.length]; return Number(e[`f${c[0]}`](...c[1].map(arg)) ?? 1) | 0; } catch (x) { if (x instanceof WebAssembly.RuntimeError) throw x; return 7; } finally { depth--; }
      },
      2: (a) => { if ((a & 7) === 3) throw new TypeError(`no ${a}`); return a + 1; },
    } };
    try {
      const module = new WebAssembly.Module(Buffer.from(base64, 'base64'));
      e = new WebAssembly.Instance(module, imports).exports;
    } catch (x) { console.log(JSON.stringify([`${x.name}: ${x.message}`])); continue; }
    for (let round = 0; round < 3; round++) {
      for (const [f, given] of calls) {
        e.g0.value = 3000;
        turns = 0;
        note(`f${f}`, () => e[`f${f}`](...given.map(arg)));
      }
      out.push(`memory ${e.memory.buffer.byteLength} ${hash(e.memory.buffer)}`);
      if (e.second) out.push(`second ${hash(e.second.buffer)}`);
      for (const k in e) if (k[0] === 'g') out.push(`${k} ${show(e[k].value)}`);
      for (let i = 0; i < e.table.length; i++) out.push(`table ${show(e.table.get(i))}`);
    }
    console.log(JSON.stringify(out));
  }
}

if (process.argv[2] === '--run') {
  const list = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
  // with a time limit, loops are translated so that they can be stopped
  if (process.env.WASMFUZZ_TIMED) { globalThis.wasmfuzz = () => run(list); vm.runInThisContext('wasmfuzz()', { timeout: 60000 }); } else run(list);
  await new Promise((written) => process.stdout.write('', written)); // or Node loses the end of a long line
  process.exit(0);
}

// ---------------------------------------------------------------- comparing

const o = { count: 1000, seed: Date.now() % 1e6 | 0, bin: path.join(root, 'bode'), node: process.execPath, jobs: 2, seconds: 50, show: 10, case: null, keep: path.join(os.tmpdir(), 'wasmfuzz') };
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i].slice(2);
  if (a === 'bin' || a === 'node' || a === 'keep') o[a] = process.argv[++i];
  else if (a in o) o[a] = +process.argv[++i];
  else { console.error(`unknown option ${process.argv[i]}`); process.exit(2); }
}
// V8's optimizing compiler joins equal calls and then names the place of one of them for all in stack traces: its first compiler is the measure.
const engines = [['node', o.node, {}, '--liftoff-only'], ['interpreter', o.bin, { BODE_JIT: 'off' }], ['warm', o.bin, {}], ['machine code', o.bin, { BODE_JIT: 'always' }], ['with exits', o.bin, { BODE_JIT: 'always,count', WASMFUZZ_TIMED: '1' }], ['no room', o.bin, { BODE_JIT: 'always,small' }]];
expectJit(o.bin);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmfuzz-'));
process.on('exit', () => fs.rmSync(temp, { recursive: true, force: true }));
let files = 0;

async function ask([, bin, env, ...flags], file) {
  return new Promise((resolve) => {
    const p = spawn(bin, [...flags, self, '--run', file], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', late = false;
    const timer = setTimeout(() => { late = true; p.kill('SIGKILL'); }, 40000);
    p.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    p.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    p.on('close', (code, signal) => { clearTimeout(timer); resolve({ lines: out.split('\n').slice(0, -1), end: late ? 'late' : code === 0 ? '' : `${code ?? signal} ${err.slice(0, 400)}` }); });
  });
}
async function every(list, which = engines) {
  const file = path.join(temp, `${files++}.json`);
  fs.writeFileSync(file, JSON.stringify(list));
  const all = [];
  for (const e of which) all.push(await ask(e, file));
  fs.rmSync(file);
  return all;
}
const pack = (m) => [encode(m).toString('base64'), m.calls];
/** Which engines do something else than the interpreter with module `i`; Node counts only if NaNs are all the same. */
const differ = (all, i, same) => engines.map(([name], k) => [name, k]).filter(([, k]) => k !== 1 && (k > 0 || same) && all[k].lines[i] !== all[1].lines[i]).map(([name]) => name);

if (o.case !== null) {
  const m = make(o.case);
  let who = differ(await every([pack(m)]), 0, m.same);
  console.log(`seed ${o.case}: ${who.length ? `${who.join(', ')} differ from the interpreter` : 'all agree'}`);
  if (who.length) {
    // leaves out calls and statements as long as the first of them still differs
    const used = engines.filter(([name]) => name === who[0] || name === 'interpreter');
    const shows = async (x) => { const [a, b] = await every([pack(x)], used); return a.lines[0] !== b.lines[0] && !/CompileError|Maximum call stack/.test(`${a.lines[0]}${b.lines[0]}`); };
    const shrink = async (list, least) => {
      for (let size = list.length >> 1 || 1; size > 0; size >>= 1) {
        for (let i = 0; i + size <= list.length && list.length - size >= least;) { const gone = list.splice(i, size); if (!await shows(m)) { list.splice(i, 0, ...gone); i += size; } }
      }
    };
    await shrink(m.calls, 1);
    for (let again = 0; again < 2; again++) for (const f of m.funcs) await shrink(f.body, 0);
    await shrink(m.calls, 1);
    const all = await every([pack(m)]);
    fs.mkdirSync(o.keep, { recursive: true });
    const file = path.join(o.keep, `${o.case}`);
    fs.writeFileSync(`${file}.wasm`, encode(m));
    fs.writeFileSync(`${file}.json`, JSON.stringify([pack(m)]));
    console.log(`${m.funcs.map((f) => f.body.length)} statements left, ${m.calls.length} calls; ${file}.wasm, .json for --run`);
    const base = JSON.parse(all[1].lines[0] ?? '[]');
    all.forEach((a, k) => {
      if (a.end) console.log(`${engines[k][0]}: ${a.end}`);
      const mine = JSON.parse(a.lines[0] ?? '[]');
      const at = base.findIndex((x, i) => x !== mine[i]);
      if (at >= 0) console.log(`${engines[k][0]}, line ${at}: ${mine[at]}\n  the interpreter: ${base[at]}`);
    });
  }
  process.exit(who.length ? 1 : 0);
}

let done = 0, late = 0;
const end = Date.now() + o.seconds * 1000, bad = { bode: [], node: [] };
const seeds = Array.from({ length: Math.ceil(o.count / BATCH) }, (_, i) => o.seed + i * BATCH);
async function worker() {
  for (let seed; Date.now() < end && (seed = seeds.shift()) !== undefined;) {
    const list = Array.from({ length: BATCH }, (_, i) => make(seed + i));
    const all = await every(list.map(pack));
    if (all.some((a) => a.end === 'late')) { late++; console.log(`  too slow: ${all.map((a, i) => `${engines[i][0]} ${a.lines.length}`).join(', ')} of the batch from ${seed}`); continue; }
    all.forEach((a, i) => { if (a.end) bad.bode.push(`${seed + a.lines.length} ${engines[i][0]} ended with ${a.end}`); });
    for (let i = 0; i < BATCH; i++) {
      const who = differ(all, i, list[i].same);
      if (who.length) (who[0] === 'node' ? bad.node : bad.bode).push(`${seed + i} ${who.join(', ')}`);
      if (/^\["CompileError/.test(all[0].lines[i])) bad.node.push(`${seed + i} is not valid: ${all[0].lines[i]}`);
    }
    done += BATCH;
  }
}
await Promise.all(Array.from({ length: o.jobs }, worker));
console.log(`${done} modules from seed ${o.seed}: ${bad.bode.length} where machine code and interpreter differ, ${bad.node.length} where both differ from Node; ${late} batches left out`);
for (const b of [...bad.bode, ...bad.node].slice(0, o.show)) console.log(`  ${b}`);
process.exitCode = bad.bode.length || bad.node.length || !done ? 1 : 0;
