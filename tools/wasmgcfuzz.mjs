#!/usr/bin/env node
// Random WebAssembly modules that work with references: structs, arrays, i31, casts, types that are recursive or extend each other, tables,
// globals, exceptions, and references that JavaScript holds, gives back and lets go. bode has to agree with Node in every result, trap and
// refused argument, in who is who, and in what all objects hold in the end, also with a collection at every turn.
//
//   node tools/wasmgcfuzz.mjs [--count N] [--seed N] [--bin PATH] [--node PATH] [--jobs N] [--seconds N] [--show N] [--case SEED] [--keep DIR]
//
// --count  how many cases (default 400), in batches of 20
// --seconds  begins no batch after that time (default 50)
// --case   runs one seed, shows the first difference of every engine, and leaves the modules in --keep
//
// A case is two modules that share groups of types, which have other numbers in the second. That one takes functions, a table and a global of
// the first, so types are compared by what they are; and objects go to and fro through a list of JavaScript.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectJit } from './jit_check.mjs';

const self = fileURLToPath(import.meta.url), root = path.resolve(path.dirname(self), '..');
const BATCH = 20;

// ---------------------------------------------------------------- bytes

const I32 = 0x7f, I64 = 0x7e, F64 = 0x7c, V128 = 0x7b, I8 = 0x78, I16 = 0x77;
const HEAPS = { any: 0x6e, eq: 0x6d, i31: 0x6c, struct: 0x6b, array: 0x6a, none: 0x71, func: 0x70, nofunc: 0x73, extern: 0x6f, noextern: 0x72 };
const uns = (n) => { const o = []; do { let b = n & 127; n >>>= 7; if (n) b |= 128; o.push(b); } while (n); return o; };
const sig = (n) => { const o = []; n = BigInt(n); for (;;) { const b = Number(n & 127n); n >>= 7n; if (n === 0n && !(b & 64) || n === -1n && b & 64) { o.push(b); return o; } o.push(b | 128); } };
const vec = (a) => [...uns(a.length), ...a.flat()];
const section = (id, b) => [id, ...uns(b.length), ...b];
const text = (s) => [...uns(s.length), ...Buffer.from(s, 'latin1')];
const ref = (h, n = true) => ({ h, n });
const isRef = (t) => typeof t === 'object';
const heap = (h) => (typeof h === 'number' ? sig(h) : [HEAPS[h]]);
const typeBytes = (t) => (isRef(t) ? (typeof t.h === 'string' && t.n ? [HEAPS[t.h]] : [t.n ? 0x63 : 0x64, ...heap(t.h)]) : [t]);
const unpacked = (t) => (t === I8 || t === I16 ? I32 : t);

function random(seed) {
  let s = (seed * 2654435761 + 12345) >>> 0;
  const next = () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; };
  const below = (n) => next() % n;
  return { next, below, pick: (a) => a[below(a.length)], chance: (p) => below(1000) < p * 1000 };
}

// ---------------------------------------------------------------- types

/** Groups of types, each [{ kind, up, final, fields | params, results }]; types are named by their place in the list of all. The first two are a struct and an array. */
function makeGroups(r) {
  const all = [], groups = [];
  const storage = (known) => {
    const k = r.below(20);
    if (k < 9) return r.pick([I32, I32, I64, F64, I8, I16, I8, V128]);
    if (k < 13) return ref(r.pick(['any', 'any', 'eq', 'i31', 'struct', 'array', 'func', 'extern', 'none']));
    return ref(r.below(known));
  };
  // (what may not be null is of a type that comes before, so that there is an end to making it)
  const solid = (t, at) => (isRef(t) && r.chance(0.25) && !['none', 'nofunc', 'noextern'].includes(t.h) && (typeof t.h === 'number' ? t.h < at : at > 1 || t.h !== 'struct' && t.h !== 'array') ? ref(t.h, false) : t);
  const count = 3 + r.below(4);
  for (let g = 0; g < count; g++) {
    const size = 1 + r.below(3), from = all.length, known = from + size;
    // (what it extends must have been made, also for types of the same group)
    for (let i = 0; i < size; i++) {
      const at = from + i, kind = at < 2 ? ['struct', 'array'][at] : r.pick(['struct', 'struct', 'struct', 'array', 'array', 'func']);
      const over = all.map((t, k) => k).filter((k) => all[k].kind === kind && !all[k].final), up = over.length && r.chance(0.6) ? r.pick(over) : -1, t = { kind, up, final: r.chance(0.15), group: g };
      const field = () => ({ t: solid(storage(known), at), mut: r.chance(0.7) });
      const finer = (f) => (f.mut || !isRef(f.t) || r.chance(0.5) ? f : { t: ref(f.t.h, solid(f.t, at).n), mut: false });
      if (kind === 'func') {
        if (up >= 0) { t.params = all[up].params; t.results = all[up].results; } else {
          t.params = Array.from({ length: r.below(4) }, () => solid(unpacked(r.chance(0.5) ? storage(known) : I32), at)).filter((x) => x !== V128);
          t.results = Array.from({ length: r.pick([0, 1, 1, 1, 1, 2]) }, () => unpacked(storage(known))).filter((x) => x !== V128);
        }
      } else if (kind === 'array') t.fields = [up >= 0 ? finer(all[up].fields[0]) : field()];
      else t.fields = [...(up >= 0 ? all[up].fields.map(finer) : []), ...Array.from({ length: r.below(4) }, field)];
      all.push(t);
    }
    groups.push(all.slice(from));
  }
  return { groups, all };
}

/** The same types with other numbers: as in a module that has `extra` other types before them. */
function shifted(all, extra) {
  const move = (t) => (isRef(t) && typeof t.h === 'number' ? ref(t.h + extra, t.n) : t);
  return all.map((t) => ({ ...t, up: t.up < 0 ? -1 : t.up + extra, fields: t.fields?.map((f) => ({ t: move(f.t), mut: f.mut })), params: t.params?.map(move), results: t.results?.map(move) }));
}

// ---------------------------------------------------------------- making modules

const FUEL = 0;
class Maker {
  /** `types`: all of them, the first `plain` being structs of their own; `lent`: the types of functions, table and global that come from another module */
  constructor(r, types, plain, lent) {
    this.r = r; this.types = types; this.plain = plain; this.lent = lent;
    const find = (kind) => types.findIndex((t, i) => i >= plain && t.kind === kind);
    this.struct = find('struct'); this.array = find('array');
    this.near = types.map((t, i) => i).filter((i) => i >= plain);
    // functions that every module takes: log(i32), seen(anyref), give(i32) → anyref, turn(externref) → externref
    this.sigs = [];
    const type = (params, results) => { this.sigs.push({ kind: 'func', up: -1, final: true, params, results, own: true }); return types.length + this.sigs.length - 1; };
    const any = ref('any'), ext = ref('extern');
    this.funcs = [[type([I32], []), 'log'], [type([any], []), 'seen'], [type([I32], [any]), 'give'], [type([ext], [ext]), 'turn']].map(([t, name]) => ({ type: t, name, from: 'm' }));
    if (lent) lent.funcs.forEach((f) => this.funcs.push({ type: f.type, name: f.name, from: 'a' }));
    this.own = this.funcs.length;
    const kinds = this.near.filter((i) => types[i].kind === 'func');
    const more = Array.from({ length: 4 + r.below(3) }, () => type(Array.from({ length: r.below(4) }, () => this.anyType()), Array.from({ length: r.pick([0, 1, 1, 1, 2]) }, () => this.anyType(true))));
    this.all = [...types, ...this.sigs];
    for (const t of [...kinds, ...more]) this.funcs.push({ type: t, own: true });
    // globals: the fuel, then one for each of some types; tables: any, one of the structs, functions
    this.globals = [...(lent ? [{ t: lent.global, mut: true, from: 'a' }] : [])];
    const own = [ref('any'), ref(this.struct), ref(this.array), ref(r.pick(this.near)), I32, ref('extern'), ref(r.pick(this.near))];
    own.forEach((t, k) => this.globals.push({ t, mut: k < 5 }));
    this.fuel = this.globals.length;
    this.globals.push({ t: I32, mut: true });
    this.tables = [...(lent ? [{ t: lent.table, from: 'a' }] : []), { t: any }, { t: ref(this.struct) }, { t: ref('func') }];
    // passive segments: references for arrays of them, and bytes
    this.elems = [ref('func'), ref(this.struct), ref('any'), ref(this.array)].map((t) => ({ t, items: Array.from({ length: r.below(6) }, () => this.constant(t)) }));
  }

  anyType(nullable = false) {
    const { r } = this;
    return r.chance(0.45) ? r.pick([I32, I32, I64, F64]) : ref(r.chance(0.4) ? r.pick(['any', 'eq', 'struct', 'array', 'i31', 'extern', 'func']) : r.pick(this.near), nullable || r.chance(0.75));
  }
  kindOf(h) { return typeof h === 'number' ? this.all[h].kind : h; }
  top(h) { const k = this.kindOf(h); return k === 'func' || k === 'nofunc' ? 'func' : k === 'extern' || k === 'noextern' ? 'extern' : 'any'; }
  /** Whether heap type a is b or below it. */
  below(a, b) {
    if (a === b) return true;
    if (typeof a === 'number') {
      if (typeof b === 'number') { for (let t = this.all[a].up; t >= 0; t = this.all[t].up) if (t === b) return true; return false; }
      const k = this.all[a].kind;
      return b === k || k !== 'func' && (b === 'eq' || b === 'any');
    }
    if (a === 'none') return this.top(b) === 'any';
    if (a === 'nofunc') return this.top(b) === 'func';
    if (a === 'noextern') return b === 'extern';
    if (b === 'any') return a !== 'func' && a !== 'extern';
    return b === 'eq' && ['i31', 'struct', 'array'].includes(a);
  }
  fits(a, b) { return isRef(a) && isRef(b) ? (!a.n || b.n) && this.below(a.h, b.h) : a === b; }

  // ---- values that are constant

  num(t) {
    const { r } = this;
    if (t === I32) return [0x41, ...sig(r.pick([0, 1, 2, 3, 5, 7, -1, 100, 255, 256, 32768, 65535, 0x7fffffff, -0x80000000, 0x40000000, -0x40000001, r.below(8)]))];
    if (t === I64) return [0x42, ...sig(r.pick([0n, 1n, -1n, 0x123456789abcdefn, 0x7fffffffffffffffn, BigInt(r.below(100))]))];
    if (t === F64) return [0x44, ...new Uint8Array(new Float64Array([r.pick([0, -0, 1.5, -2, 1e300, Infinity, 0.1, r.below(100)])]).buffer)];
    return [0xfd, 0x0c, ...Array.from({ length: 16 }, () => r.below(256))];
  }
  func(h, d) {
    const { r } = this, list = this.funcs.map((f, i) => i).filter((i) => this.below(this.funcs[i].type, h));
    return list.length ? [0xd2, ...uns(r.pick(list))] : undefined;
  }
  /** The least there is of a type; what may be null is. */
  least(t) {
    if (!isRef(t)) return t === V128 ? [0xfd, 0x0c, ...Array(16).fill(0)] : t === I32 ? [0x41, 0] : t === I64 ? [0x42, 0] : [0x44, 0, 0, 0, 0, 0, 0, 0, 0];
    if (t.n) return [0xd0, ...heap(t.h)];
    return this.fresh(t.h, (x) => this.least(x));
  }
  /** Makes an object of heap type h, which is not null, of parts that `part` gives. */
  fresh(h, part, constant = true) {
    const { r } = this, k = this.kindOf(h);
    if (k === 'func') return this.func(h);
    if (k === 'extern') return [...this.fresh('any', part, constant), 0xfb, 27];
    if (k === 'any' || k === 'eq' || k === 'i31') return [...part(I32), 0xfb, 28];
    const id = typeof h === 'number' ? h : h === 'struct' ? this.struct : this.array, t = this.all[id];
    if (k === 'struct') {
      if (r.chance(0.15) && t.fields.every((f) => !isRef(f.t) || f.t.n)) return [0xfb, 1, ...uns(id)];
      return [...t.fields.flatMap((f) => part(unpacked(f.t))), 0xfb, 0, ...uns(id)];
    }
    const f = t.fields[0], n = r.below(6);
    if (!constant && r.chance(0.5)) {
      const length = [...part(I32), 0x41, 15, 0x71], seg = this.elems.findIndex((s) => this.fits(s.t, f.t));
      if (!isRef(f.t) && r.chance(0.4)) return [0x41, r.below(20), 0x41, r.below(5), 0xfb, 9, ...uns(id), 0];
      if (seg >= 0 && r.chance(0.5)) return [0x41, 0, 0x41, ...sig(r.chance(0.9) ? r.below(this.elems[seg].items.length + 1) : 9), 0xfb, 10, ...uns(id), ...uns(seg)];
      return isRef(f.t) && !f.t.n || r.chance(0.6) ? [...part(unpacked(f.t)), ...length, 0xfb, 6, ...uns(id)] : [...length, 0xfb, 7, ...uns(id)];
    }
    return [...Array.from({ length: n }, () => part(unpacked(f.t))).flat(), 0xfb, 8, ...uns(id), ...uns(n)];
  }
  constant(t, d = 0) {
    if (!isRef(t)) return this.num(t);
    if (d > 2 || t.n && this.r.chance(0.3)) return this.least(t);
    if (t.h === 'none' || t.h === 'nofunc' || t.h === 'noextern') return this.least(t);
    const pick = this.under(t.h);
    return this.fresh(pick, (x) => this.constant(x, d + 1)) ?? this.least(t);
  }
  /** Some heap type that is h or below it. */
  under(h) {
    const { r } = this;
    if (this.kindOf(h) === 'func' || r.chance(0.4) && typeof h === 'number') return h;
    const list = this.near.filter((i) => this.below(i, h));
    return list.length && r.chance(0.85) ? r.pick(list) : h;
  }

  // ---- functions

  local(t) { this.locals.push(t); return this.base + this.locals.length - 1; }
  /** Code that has `make` with a reference which is not null, in a local variable, or else gives the least of `t` (nothing without `t`). */
  guard(from, h, t, make) {
    const { r } = this, x = this.local(ref(h)), get = [0x20, ...uns(x)];
    if (r.chance(0.04)) return [...from, 0x21, ...uns(x), ...make(get)];
    return [...from, 0x22, ...uns(x), 0xd1, 0x04, ...(t === undefined ? [0x40] : typeBytes(t)), ...(t === undefined ? [] : this.least(t)), 0x05, ...make(get), 0x0b];
  }
  /** The same with the index of an element. */
  element(d, id, t, make) {
    const i = this.local(I32);
    return this.guard(this.value(ref(id), d + 1), id, t, (get) => [...get, 0xfb, 15, 0x45, 0x04, ...(t === undefined ? [0x40] : typeBytes(t)), ...(t === undefined ? [] : this.least(t)), 0x05,
      ...this.value(I32, d + 1), ...(this.r.chance(0.03) ? [] : [...get, 0xfb, 15, 0x70]), 0x21, ...uns(i), ...make(get, [0x20, ...uns(i)]), 0x0b]);
  }
  /** Something of type t out of an object, a variable or a call. */
  taken(t, d) {
    const { r } = this, v = (x) => this.value(x, d + 1), ways = [];
    const wanted = (x) => (isRef(t) ? this.fits(unpacked(x), ref(t.h, true)) : unpacked(x) === t);
    const read = (f) => (f.t === I8 || f.t === I16 ? 3 + r.below(2) : 2);
    for (const id of this.near) {
      const type = this.all[id];
      if (type.kind === 'struct') type.fields.forEach((f, i) => { if (wanted(f.t)) ways.push([f.t, (u) => this.guard(v(ref(id)), id, u, (get) => [...get, 0xfb, read(f), ...uns(id), ...uns(i)])]); });
      if (type.kind === 'array' && wanted(type.fields[0].t)) ways.push([type.fields[0].t, (u) => this.element(d, id, u, (get, i) => [...get, ...i, 0xfb, 9 + read(type.fields[0]), ...uns(id)])]);
    }
    this.funcs.forEach((f, i) => { const type = this.all[f.type]; if (type.results.length === 1 && wanted(type.results[0])) ways.push([type.results[0], () => this.call(i, d)]); });
    this.params.forEach((x, i) => { if (wanted(x)) for (let k = 0; k < 4; k++) ways.push([x, () => [0x20, ...uns(i)]]); });
    this.globals.forEach((g, i) => { if (wanted(g.t)) for (let k = 0; k < 3; k++) ways.push([g.t, () => [0x23, ...uns(i)]]); });
    this.tables.forEach((g, i) => { if (wanted(g.t)) for (let k = 0; k < 2; k++) ways.push([g.t, () => [0x41, r.below(8), 0x25, ...uns(i)]]); });
    if (!ways.length) return undefined;
    const [from, make] = r.pick(ways), code = make(isRef(from) ? ref(from.h) : unpacked(from));
    if (!isRef(t) || t.n) return code;
    // what may be null, but must not be here
    return [0x02, ...typeBytes(t), ...code, 0xd6, 0, ...this.fresh(t.h, (x) => this.least(x)), 0x0b];
  }
  call(i, d) {
    const { r } = this, f = this.funcs[i], args = this.all[f.type].params.flatMap((p) => this.value(p, d + 1));
    if (i >= 4 && r.chance(0.35)) return [...args, ...this.value(ref(f.type, r.chance(0.3)), d + 1), 0x14, ...uns(f.type)];
    if (i >= 4 && r.chance(0.1)) return [...args, 0x41, r.below(8), 0x11, ...uns(f.type), ...uns(this.tables.length - 1)];
    return [...args, 0x10, ...uns(i)];
  }
  value(t, d) {
    const { r } = this;
    if (--this.budget < 0 || d > 6) return this.least(t);
    const v = (x) => this.value(x, d + 1);
    if (r.chance(0.08)) return [...v(I32), 0x04, ...typeBytes(t), ...v(t), 0x05, ...v(t), 0x0b];
    if (r.chance(0.04)) return [...v(t), ...v(t), ...v(I32), 0x1c, 1, ...typeBytes(t)];
    if (r.chance(0.45)) { const got = this.taken(t, d); if (got) return got; }
    if (!isRef(t)) {
      if (t === I32) {
        const k = r.below(12), any = () => v(ref(r.pick(['any', 'any', 'eq'])));
        if (k < 2) return [...v(I32), ...v(I32), r.pick([0x6a, 0x6b, 0x73, 0x71, 0x46])];
        if (k === 2) { const id = r.pick(this.near); return this.kindOf(id) === 'array' ? this.guard(v(ref(id)), id, I32, (get) => [...get, 0xfb, 15]) : [...v(ref(id)), 0xd1]; }
        if (k < 5) return [...any(), 0xfb, 20 + r.below(2), ...heap(r.pick([...this.near.filter((i) => this.kindOf(i) !== 'func'), 'i31', 'struct', 'array', 'eq', 'none']))];
        if (k === 5) return [...v(ref('func')), 0xfb, 20 + r.below(2), ...heap(r.pick([...this.near.filter((i) => this.kindOf(i) === 'func'), 'func', 'nofunc']))];
        if (k === 6) return [...v(ref('eq')), ...v(ref('eq')), 0xd3];
        if (k === 7) return this.guard(v(ref('i31')), 'i31', I32, (get) => [...get, 0xfb, 29 + r.below(2)]);
        if (k === 8) return [...any(), 0xd1];
        if (k === 9) return [0xfc, 16, ...uns(r.below(this.tables.length))];
      }
      if (t === I64 && r.chance(0.3)) return r.chance(0.5) ? [...v(I64), ...v(I64), 0x7c] : [...v(V128), 0xfd, 29, r.below(2)];
      if (t === F64 && r.chance(0.3)) return [...v(I32), 0xb7];
      return this.num(t);
    }
    if (t.n && r.chance(0.06)) return this.least(t);
    const top = this.top(t.h);
    if (['none', 'nofunc', 'noextern'].includes(t.h)) return this.least(t);
    if (t.h === 'any' && r.chance(0.15)) return t.n || r.chance(0.5) ? t.n ? [...v(ref('extern')), 0xfb, 26] : [...v(ref('extern', false)), 0xfb, 26] : this.fresh('i31', v, false);
    if (t.h === 'extern' && r.chance(0.6)) return [...v(ref('any', t.n)), 0xfb, 27];
    // casts, which can fail
    if (top !== 'extern' && r.chance(0.3)) {
      const over = ref(top), x = this.local(over), get = [0x20, ...uns(x)];
      if (r.chance(0.05)) return [...v(over), 0xfb, t.n ? 23 : 22, ...heap(t.h)];
      if (r.chance(0.4)) return [...v(over), 0x22, ...uns(x), 0xfb, t.n ? 21 : 20, ...heap(t.h), 0x04, ...typeBytes(t), ...get, 0xfb, t.n ? 23 : 22, ...heap(t.h), 0x05, ...v(t), 0x0b];
      // br_on_cast: leaves the block with it; br_on_cast_fail: goes on with it, or leaves an inner block with what it is otherwise
      if (r.chance(0.6)) return [0x02, ...typeBytes(t), ...v(over), 0xfb, 24, 1 | (t.n ? 2 : 0), 0, ...heap(over.h), ...heap(t.h), 0x1a, ...v(t), 0x0b];
      return [0x02, ...typeBytes(t), 0x02, ...typeBytes(over), ...v(over), 0xfb, 25, 1 | (t.n ? 2 : 0), 0, ...heap(over.h), ...heap(t.h), 0x0c, 1, 0x0b, 0x1a, ...v(t), 0x0b];
    }
    return this.fresh(this.under(t.h), v, false) ?? this.least(t);
  }

  statements(n, d) { return Array.from({ length: n }, () => this.statement(d)); }
  statement(d) {
    const { r } = this, v = (t) => this.value(t, d + 1), later = (n) => this.statements(n, d + 1).flat();
    const written = this.near.filter((i) => this.all[i].fields?.some((f) => f.mut));
    switch (r.below(d > 2 ? 14 : 20)) {
      case 0: return [...v(I32), 0x10, 0];
      case 1: return [...v(ref('any')), 0x10, 1];
      case 2: case 3: case 4: case 5: {
        if (!written.length) return [];
        const id = r.pick(written), fields = this.all[id].fields;
        if (this.kindOf(id) === 'array') {
          const f = fields[0];
          const k = r.below(6), same = this.near.filter((i) => this.kindOf(i) === 'array' && (isRef(f.t) ? this.fits(this.all[i].fields[0].t, f.t) : this.all[i].fields[0].t === f.t));
          if (k === 0) return this.element(d, id, undefined, (get, i) => [...get, ...i, ...v(unpacked(f.t)), ...get, 0xfb, 15, ...i, 0x6b, 0xfb, 16, ...uns(id)]);
          if (k === 1) { const from = r.pick(same); return this.element(d, id, undefined, (get, i) => this.element(d, from, undefined, (other, j) => [...get, ...i, ...other, ...j, ...v(I32), 0x41, 3, 0x71, 0xfb, 17, ...uns(id), ...uns(from)])); }
          if (k === 2 && !isRef(f.t)) return this.element(d, id, undefined, (get, i) => [...get, ...i, 0x41, r.below(20), 0x41, r.below(3), 0xfb, 18, ...uns(id), 0]);
          const seg = this.elems.findIndex((s) => this.fits(s.t, f.t));
          if (k === 3 && seg >= 0) return this.element(d, id, undefined, (get, i) => [...get, ...i, 0x41, 0, 0x41, r.below(3), 0xfb, 19, ...uns(id), ...uns(seg)]);
          return this.element(d, id, undefined, (get, i) => [...get, ...i, ...v(unpacked(f.t)), 0xfb, 14, ...uns(id)]);
        }
        const i = r.pick(fields.map((f, k) => k).filter((k) => fields[k].mut));
        return this.guard(v(ref(id)), id, undefined, (get) => [...get, ...v(unpacked(fields[i].t)), 0xfb, 5, ...uns(id), ...uns(i)]);
      }
      case 6: case 7: { const list = this.globals.map((g, i) => i).filter((i) => this.globals[i].mut && i !== this.fuel), i = r.pick(list); return [...v(this.globals[i].t), 0x24, ...uns(i)]; }
      case 8: { const i = r.below(this.tables.length); return [0x41, r.below(8), ...v(this.tables[i].t), 0x26, ...uns(i)]; }
      case 9: case 10: { const list = this.params.map((t, i) => i); if (!list.length) return []; const i = r.pick(list); return [...v(this.params[i]), 0x21, ...uns(i)]; }
      case 11: { const i = r.below(this.funcs.length); return [...this.call(i, d), ...this.all[this.funcs[i].type].results.map(() => 0x1a)]; }
      case 12: { const i = r.below(this.tables.length), n = r.below(3); return r.chance(0.3) ? [...v(this.tables[i].t), 0x41, 1, 0xfc, 15, ...uns(i), 0x1a] : [0x41, r.below(6), ...v(this.tables[i].t), 0x41, n, 0xfc, 17, ...uns(i)]; }
      case 13: return r.chance(0.3) ? [...v(I32), 0x41, 7, 0x71, 0x45, 0x04, 0x40, ...v(ref('any')), 0x08, 0, 0x0b] : [...v(ref('any')), 0x1a];
      case 14: case 15: { const i = this.local(I32); return [0x41, ...sig(2 + r.below(20)), 0x21, ...uns(i), 0x03, 0x40, ...later(1 + r.below(3)), 0x20, ...uns(i), 0x41, 1, 0x6b, 0x22, ...uns(i), 0x0d, 0, 0x0b]; }
      case 16: case 17: return [...v(I32), 0x04, 0x40, ...later(1 + r.below(2)), 0x05, ...later(r.below(2)), 0x0b];
      // what is thrown inside, or by what is called there, is given to seen()
      case 18: return [0x02, ...typeBytes(ref('any')), 0x1f, 0x40, 1, 0, 0, 0, ...later(2), 0x0b, ...v(ref('any')), 0x0b, 0x10, 1];
      default: return [...this.funcs.slice(4).length ? this.call(4 + r.below(this.funcs.length - 4), d) : [], 0x1a].slice(0, 0);
    }
  }
  body(f) {
    const type = this.all[f.type], { r } = this;
    this.params = [...type.params]; this.base = 0; this.locals = [];
    // variables of the function are parameters that begin with nothing
    const own = Array.from({ length: 2 + r.below(4) }, () => this.anyType(true));
    this.params.push(...own); this.base = this.params.length;
    this.budget = 90;
    const fuel = uns(this.fuel);
    const code = [0x23, ...fuel, 0x45, 0x04, 0x40, ...type.results.flatMap((t) => this.least(t)), 0x0f, 0x0b, 0x23, ...fuel, 0x41, 1, 0x6b, 0x24, ...fuel, ...this.statements(2 + r.below(5), 0).flat()];
    const next = this.funcs.findIndex((g, i) => i >= this.own && this.funcs[i].type === f.type && g !== f);
    this.budget = Math.max(this.budget, 20);
    if (next >= 0 && r.chance(0.3)) code.push(...type.params.flatMap((p) => this.value(p, 1)), ...(r.chance(0.5) ? [0x12, ...uns(next)] : [0xd2, ...uns(next), 0x15, ...uns(f.type)]));
    else code.push(...type.results.flatMap((t) => this.value(t, 1)));
    return [...vec([...own, ...this.locals].map((t) => [1, ...typeBytes(t)])), ...code, 0x0b];
  }

  // ---- the module

  encode() {
    const composite = (t) => (t.kind === 'func' ? [0x60, ...vec(t.params.map(typeBytes)), ...vec(t.results.map(typeBytes))] : t.kind === 'array' ? [0x5e, ...field(t.fields[0])] : [0x5f, ...vec(t.fields.map(field))]);
    const field = (f) => [...typeBytes(f.t), f.mut ? 1 : 0];
    const type = (t) => (t.own || t.up < 0 && t.final ? composite(t) : [t.final ? 0x4f : 0x50, ...vec(t.up < 0 ? [] : [uns(t.up)]), ...composite(t)]);
    const groups = [];
    for (const t of this.all) { const last = groups.at(-1); if (!t.own && last && last[0].group === t.group) last.push(t); else groups.push([t]); }
    // functions with which JavaScript looks into objects: is it one of the type, its fields, its length, its elements
    const looks = [], look = (name, params, results, code) => { this.sigs.push({ kind: 'func', up: -1, final: true, params, results, own: true }); groups.push([this.sigs.at(-1)]); looks.push({ name, type: this.types.length + this.sigs.length - 1, code: [0, ...code, 0x0b] }); };
    this.near.forEach((id, n) => {
      const t = this.all[id], shown = (f, code) => (f.t === V128 ? [I64, [...code, 0xfd, 29, 1]] : [unpacked(f.t), code]), op = (f, base) => (f.t === I8 || f.t === I16 ? base + 1 : base);
      if (t.kind === 'func') { look(`is${n}`, [ref('func')], [I32], [0x20, 0, 0xfb, 20, ...heap(id)]); return; }
      look(`is${n}`, [ref('any')], [I32], [0x20, 0, 0xfb, 20, ...heap(id)]);
      if (t.kind === 'array') { const f = t.fields[0], [u, code] = shown(f, [0x20, 0, 0x20, 1, 0xfb, op(f, 11), ...uns(id)]); look(`length${n}`, [ref(id)], [I32], [0x20, 0, 0xfb, 15]); look(`at${n}`, [ref(id), I32], [u], code); }
      else t.fields.forEach((f, i) => { const [u, code] = shown(f, [0x20, 0, 0xfb, op(f, 2), ...uns(id), ...uns(i)]); look(`field${n}_${i}`, [ref(id)], [u], code); });
    });
    const tagType = groups.length; void tagType;
    const mine = this.funcs.filter((f) => f.own), bodies = mine.map((f) => this.body(f)), first = this.funcs.length;
    const imports = [...this.funcs.filter((f) => !f.own).map((f) => [...text(f.from), ...text(f.name), 0, ...uns(f.type)])];
    if (this.lent) imports.push([...text('a'), ...text('table'), 1, ...typeBytes(this.tables[0].t), 0, 8], [...text('a'), ...text('global'), 3, ...typeBytes(this.globals[0].t), 1]);
    imports.push([...text('m'), ...text('tag'), 4, 0, ...uns(this.funcs[1].type)]);
    const o = [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0];
    o.push(...section(1, vec(groups.map((g) => (g.length === 1 ? type(g[0]) : [0x4e, ...vec(g.map(type))])))));
    o.push(...section(2, vec(imports)));
    o.push(...section(3, vec([...mine, ...looks].map((f) => uns(f.type)))));
    o.push(...section(4, vec(this.tables.filter((t) => !t.from).map((t) => (t.t.n ? [...typeBytes(t.t), 0, 8] : [])))));
    o.push(...section(6, vec(this.globals.filter((g) => !g.from).map((g, i) => [...typeBytes(g.t), g.mut ? 1 : 0, ...(this.globals.indexOf(g) === this.fuel ? [0x41, 0] : this.constant(g.t)), 0x0b]))));
    const exports = [];
    this.funcs.forEach((f, i) => { if (f.own) exports.push([...text(`f${i}`), 0, ...uns(i)]); else exports.push([...text(`import${i}`), 0, ...uns(i)]); });
    looks.forEach((f, i) => exports.push([...text(f.name), 0, ...uns(first + i)]));
    this.tables.forEach((t, i) => exports.push([...text(`table${i}`), 1, ...uns(i)]));
    this.globals.forEach((g, i) => exports.push([...text(i === this.fuel ? 'fuel' : `global${i}`), 3, ...uns(i)]));
    o.push(...section(7, vec(exports)));
    o.push(...section(9, vec([...this.elems.map((s) => [5, ...typeBytes(s.t), ...vec(s.items.map((c) => [...c, 0x0b]))]),
      // (functions for the table that calls go through)
      [6, ...uns(this.tables.length - 1), 0x41, 0, 0x0b, HEAPS.func, ...vec(this.funcs.slice(-5).map((f) => [0xd2, ...uns(this.funcs.indexOf(f)), 0x0b]))]])));
    o.push(...section(12, uns(1)));
    o.push(...section(10, vec([...bodies, ...looks.map((f) => f.code)].map((b) => [...uns(b.length), ...b]))));
    o.push(...section(11, vec([[1, ...vec(Array.from({ length: 64 }, (_, i) => [i * 37 & 255]))]])));
    return Buffer.from(o);
  }
  /** What JavaScript has to know: of each function its parameters, of each type what it is. */
  outline() {
    const plain = (t) => (isRef(t) ? (typeof t.h === 'number' ? t.h - this.plain : t.h) : t);
    return {
      calls: this.funcs.map((f, i) => [i, this.all[f.type]]).filter(([i]) => this.funcs[i].own).map(([i, t]) => [`f${i}`, t.params.map(plain)]),
      types: this.near.map((id) => { const t = this.all[id]; return t.kind === 'struct' ? t.fields.length : t.kind === 'array' ? -1 : -2; }),
      tables: this.tables.length, globals: this.globals.length - 1,
    };
  }
}

function make(seed) {
  const r = random(seed), { all } = makeGroups(r);
  const a = new Maker(r, all, 0), extra = 1 + r.below(2);
  const table = 1, global = 1, funcs = a.funcs.map((f, i) => ({ type: f.type, name: `f${i}`, own: f.own })).filter((f) => f.own && f.type < all.length);
  const move = (t) => (typeof t.h === 'number' ? ref(t.h + extra, t.n) : t);
  const other = Array.from({ length: extra }, (_, i) => ({ kind: 'struct', up: -1, final: false, group: -1 - i, fields: Array.from({ length: i + 5 }, () => ({ t: I32, mut: true })) }));
  const b = new Maker(r, [...other, ...shifted(all, extra)], extra, { funcs: funcs.map((f) => ({ type: f.type + extra, name: f.name })), table: move(a.tables[table].t), global: move(a.globals[global].t) });
  const steps = Array.from({ length: 24 }, () => [r.next(), r.next(), r.next(), r.next(), r.next()]);
  return { modules: [a, b].map((m) => m.encode().toString('base64')), about: [a, b].map((m) => m.outline()), lent: { table: `table${table}`, global: `global${global}` }, steps };
}

// ---------------------------------------------------------------- running them, in each engine

function run(list) {
  for (const { modules, about, lent, steps } of list) {
    const out = [], ids = new WeakMap(), tag = new WebAssembly.Tag({ parameters: ['anyref'] });
    // what JavaScript holds: some objects, of which the oldest are let go
    let pool = [null, 5, -0x40000000, 0x40000000, 1.5, 'text', { js: 1 }], count = 0, exports = [], turns = 0;
    const name = (o) => { let n = ids.get(o); if (n === undefined) ids.set(o, n = ++count); return n; };
    const show = (v) => (Array.isArray(v) ? `[${v.map(show)}]` : typeof v === 'bigint' ? `${v}n` : typeof v === 'function' ? `function ${v.name}` : v !== null && typeof v === 'object' ? `#${name(v)}` : Object.is(v, -0) ? '-0' : typeof v === 'string' ? `'${v}'` : `${v}`);
    const hold = (v) => { if (v !== null && typeof v === 'object' && !Array.isArray(v)) { pool.push(v); if (pool.length > 30) pool.splice(7, 5); } if (Array.isArray(v)) v.forEach(hold); return v; };
    const note = (what, f) => {
      try { out.push(`${what} ${show(hold(f()))}`); } catch (x) {
        if (x instanceof WebAssembly.Exception && x.is(tag)) out.push(`${what} threw ${show(hold(x.getArg(tag, 0)))}`);
        else out.push(`${what} ${x.name}: ${x.message}`);
      }
    };
    const m = {
      tag,
      log: (a) => { if (out.length < 600) out.push(`log ${a}`); },
      seen: (o) => { if (out.length < 600) out.push(`seen ${show(hold(o))}`); },
      give: (i) => pool[(i >>> 0) % pool.length],
      turn: (x) => { if ((++turns & 63) === 0) globalThis.gc?.(true); return (turns & 7) === 3 ? { turn: turns } : x; },
    };
    try {
      for (const text of modules) exports.push(new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(text, 'base64')), { m, a: exports.length ? { ...exports[0], table: exports[0][lent.table], global: exports[0][lent.global] } : {} }).exports);
    } catch (x) { console.log(JSON.stringify([`${x.name}: ${x.message}`])); continue; }
    const isA = (e, n, o) => { try { return e[`is${n}`](o) === 1; } catch { return false; } };
    /** All that can be reached from an object, by both modules. */
    const walk = (start) => {
      const todo = [start], met = new Set(todo), lines = [];
      while (todo.length && lines.length < 40) {
        const o = todo.shift(), parts = [];
        exports.forEach((e, which) => about[which].types.forEach((n, i) => {
          if (n === -2 || !isA(e, i, o)) return;
          const values = [];
          if (n === -1) { const l = e[`length${i}`](o); values.push(`${l}:`); for (let k = 0; k < Math.min(l, 6); k++) values.push(e[`at${i}`](o, k)); } else for (let k = 0; k < n; k++) values.push(e[`field${i}_${k}`](o));
          for (const v of values) if (v !== null && typeof v === 'object' && !met.has(v)) { met.add(v); todo.push(v); }
          const text = values.map(show).join();
          if (which === 0) parts.push(`${i}(${text})`); else if (!parts.includes(`${i}(${text})`)) parts.push(`the second: ${i}(${text})`);
        }));
        lines.push(`${show(o)} ${parts.join(' ')}`);
      }
      return lines.join('; ');
    };
    const find = (which, t, pick) => {
      if (t === I32) return [0, 1, -1, 7, 100, 2 ** 31][pick % 6];
      if (t === I64) return BigInt(pick % 1000);
      if (t === F64) return pick / 7;
      const fit = typeof t === 'number' && pick % 8 ? pool.filter((o) => isA(exports[which], t, o)) : pool;
      return fit.length ? fit[pick % fit.length] : null;
    };
    for (const [a, b, c, d, f] of steps) {
      const which = a & 1, e = exports[which], info = about[which], [fn, params] = info.calls[b % info.calls.length];
      e.fuel.value = 150;
      const given = params.map((t, i) => find(which, t, [c, d, f][i % 3] >>> i));
      note(`${which}.${fn}(${given.map(show)})`, () => e[fn](...given));
      const k = d % 9, other = pool[c % pool.length];
      if (k < 3) { const t = e[`table${f % info.tables}`]; note(`set ${show(other)}`, () => t.set(a % 8, other)); note('get', () => t.get(b % 8)); }
      else if (k < 5) { const g = e[`global${f % info.globals}`]; note(`global ${show(other)}`, () => { g.value = other; return g.value; }); }
      else if (k === 5) pool = [...pool.slice(0, 7), ...pool.slice(7).filter((_, i) => i % 3 !== a % 3)];
      else if (k === 6) globalThis.gc?.((f & 1) === 1);
    }
    for (const o of pool.slice(6)) out.push(walk(o));
    exports.forEach((e, which) => { for (let i = 0; i < about[which].globals; i++) out.push(`global ${show(e[`global${i}`].value)}`); for (let i = 0; i < about[which].tables; i++) { const t = e[`table${i}`]; out.push(`table ${t.length} ${Array.from({ length: Math.min(t.length, 12) }, (_, k) => show(t.get(k)))}`); } });
    console.log(JSON.stringify(out));
  }
}

if (process.argv[2] === '--run') {
  run(JSON.parse(fs.readFileSync(process.argv[3], 'utf8')));
  await new Promise((written) => process.stdout.write('', written)); // or Node loses the end of a long line
  process.exit(0);
}

// ---------------------------------------------------------------- comparing

const o = { count: 400, seed: Date.now() % 1e6 | 0, bin: path.join(root, 'bode'), node: process.execPath, jobs: 2, seconds: 50, show: 10, case: null, keep: path.join(os.tmpdir(), 'wasmgcfuzz') };
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i].slice(2);
  if (a === 'bin' || a === 'node' || a === 'keep') o[a] = process.argv[++i];
  else if (a in o) o[a] = +process.argv[++i];
  else { console.error(`unknown option ${process.argv[i]}`); process.exit(2); }
}
const engines = [['node', o.node, {}], ['interpreter', o.bin, { BODE_JIT: 'off' }], ['warm', o.bin, {}], ['machine code', o.bin, { BODE_JIT: 'always' }], ['collecting', o.bin, { BODE_JIT: 'always', BODE_GC: 'dead,200' }],
  ['collecting, interpreter', o.bin, { BODE_JIT: 'off', BODE_GC: 'always,150' }], ['with exits', o.bin, { BODE_JIT: 'always,count', BODE_GC: 'mixed' }]];
expectJit(o.bin);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmgcfuzz-'));
process.on('exit', () => fs.rmSync(temp, { recursive: true, force: true }));
let files = 0;

function ask([, bin, env], file) {
  return new Promise((resolve) => {
    const p = spawn(bin, ['--expose-gc', self, '--run', file], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', late = false;
    const timer = setTimeout(() => { late = true; p.kill('SIGKILL'); }, 60000);
    p.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    p.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    p.on('close', (code, signal) => { clearTimeout(timer); resolve({ lines: out.split('\n').slice(0, -1), end: late ? 'late' : code === 0 ? '' : `${code ?? signal} ${err.slice(0, 400)}` }); });
  });
}
async function every(list) {
  const file = path.join(temp, `${files++}.json`), all = [];
  fs.writeFileSync(file, JSON.stringify(list));
  for (const e of engines) all.push(await ask(e, file));
  if (o.case === null) fs.rmSync(file);
  return all;
}

if (o.case !== null) {
  const one = make(o.case), all = await every([one]);
  fs.mkdirSync(o.keep, { recursive: true });
  one.modules.forEach((m, i) => fs.writeFileSync(path.join(o.keep, `${o.case}_${i}.wasm`), Buffer.from(m, 'base64')));
  fs.writeFileSync(path.join(o.keep, `${o.case}.json`), JSON.stringify([one]));
  const base = JSON.parse(all[0].lines[0] ?? '[]');
  console.log(`seed ${o.case}: ${base.length} lines of Node; ${path.join(o.keep, `${o.case}.json`)} is for --run`);
  let bad = 0;
  all.forEach((a, k) => {
    if (a.end) { bad++; console.log(`${engines[k][0]}: ${a.end}`); }
    const mine = JSON.parse(a.lines[0] ?? '[]'), at = Array.from({ length: Math.max(base.length, mine.length) }, (_, i) => i).find((i) => base[i] !== mine[i]);
    if (at !== undefined) { bad++; console.log(`${engines[k][0]}, line ${at}: ${mine[at]}\n  Node: ${base[at]}`); }
  });
  process.exit(bad ? 1 : 0);
}

let done = 0, late = 0, traps = 0, lines = 0;
const end = Date.now() + o.seconds * 1000, bad = [];
const seeds = Array.from({ length: Math.ceil(o.count / BATCH) }, (_, i) => o.seed + i * BATCH);
async function worker() {
  for (let seed; Date.now() < end && (seed = seeds.shift()) !== undefined;) {
    const all = await every(Array.from({ length: BATCH }, (_, i) => make(seed + i)));
    if (all.some((a) => a.end === 'late')) { late++; console.log(`  too slow: ${all.map((a, i) => `${engines[i][0]} ${a.lines.length}`).join(', ')} of the batch from ${seed}`); continue; }
    all.forEach((a, i) => { if (a.end) bad.push(`${seed + a.lines.length} ${engines[i][0]} ended with ${a.end}`); });
    for (let i = 0; i < BATCH; i++) {
      const base = all[0].lines[i], who = engines.map(([name]) => name).filter((_, k) => all[k].lines[i] !== base);
      if (who.length) bad.push(`${seed + i} ${who.join(', ')}`);
      if (/^\["(?:Compile|Link)Error/.test(base)) bad.push(`${seed + i} is not valid: ${base}`);
      lines += base?.split('","').length ?? 0; traps += base?.match(/RuntimeError/g)?.length ?? 0;
    }
    done += BATCH;
  }
}
await Promise.all(Array.from({ length: o.jobs }, worker));
console.log(`${done} cases from seed ${o.seed}, ${lines} lines, ${traps} traps: ${bad.length} differences from Node; ${late} batches left out`);
for (const b of bad.slice(0, o.show)) console.log(`  ${b}`);
process.exitCode = bad.length || !done ? 1 : 0;
