#!/usr/bin/env node
// Differential fuzzing of what machine code believes: functions that got hot, and in which the world changes in the middle of an expression. Each program must print
// the same with machine code in several ways, without it, and in Node.
//
//   node tools/worldfuzz.mjs [--seed N] [--count N] [--cases N] [--jobs N] [--bin PATH] [--node PATH] [--keep DIR] [--gc MODE] [--jit WORDS] [--only TEXT] [--realms] [--self] [--show]
//
// A program has many cases. Each has a small world of its own (objects of a class and of a derived one, arrays, buffers that can shrink, maps, texts, functions) and one
// function of a few expressions over it. In each of these a hook may stand where a number is asked for: a valueOf, a getter, a call, a trap. After some calls the hook does
// one thing to the world, once: a prototype gets another method, a buffer is taken away, an array gets a hole, a built-in function is replaced. The function is
// called on a few times then. What is changed for all is put back after the case.
// Of 100 programs one or two differ from Node where V8 is not true to the standard: then all ways of bode say the same. --self leaves these out: it takes bode without
// machine code instead of Node to compare with.
// --realms has several contexts work with each other's objects while their built-ins change, half of the time by functions of one script that all of them run; after any change of what
// outdates machine code (src/epochs.blood), or of what each of them has for itself (`jit_switch`).
// --only takes just the cases whose text contains TEXT. --show prints the program of --seed.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expectJit } from './jit_check.mjs';
import { expectSource } from './lint_src.mjs';

const root = path.resolve(import.meta.dirname, '..'), args = process.argv.slice(2);
const option = (name, value) => { const i = args.indexOf(name); return i < 0 ? value : args[i + 1]; };
const first = Number(option('--seed', 1)), count = Number(option('--count', 20)), cases = Number(option('--cases', 150)), jobs = Number(option('--jobs', 2)), only = option('--only', '');
const bode = path.resolve(option('--bin', path.join(root, 'bode'))), node = option('--node', process.execPath), gc = option('--gc', ''), jit = option('--jit', ''), self = args.includes('--self');

class Random {
  constructor(seed) { this.s = Math.imul(seed, 0x9E3779B1) ^ 0x5bd1e995; }
  next() {
    let t = (this.s = (this.s + 0x6D2B79F5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(n) { return Math.floor(this.next() * n); }
  of(list) { return list[this.int(list.length)]; }
  chance(p) { return this.next() < p; }
}

// ---------------------------------------------------------------- the world

const HEAD = `const fs = require('node:fs'), vm = require('node:vm'), EE = require('node:events'), { isDeepStrictEqual: deep, types: { isNativeError } } = require('node:util');
const S = String, asText = JSON.stringify, Bytes = Uint8Array;
// (the standard leaves open which bytes a NaN has, and V8 writes others for what was undefined)
const Doubles = Float64Array, Words = Uint32Array;
const sameNaN = (v) => {
  if (!(v instanceof Doubles) || v.byteOffset % 8 || v.buffer.byteLength % 8) return v;
  const all = new Doubles(new Doubles(v.buffer)), words = new Words(all.buffer);
  for (let i = 0; i < all.length; i++) if (all[i] !== all[i]) { words[2 * i] = 0; words[2 * i + 1] = 0x7ff80000; }
  return all;
};
const text = (v, d = 0) => {
  if (v === null || v === undefined || typeof v === 'boolean') return S(v);
  if (typeof v === 'number') return is(v, -0) ? '-0' : S(v);
  if (typeof v === 'string') return asText(v.length > 60 ? v.slice(0, 60) + v.length : v);
  if (typeof v === 'bigint') return v + 'n';
  if (typeof v === 'symbol') return 'sym';
  if (typeof v === 'function') return 'fn';
  if (d > 2) return '…';
  let t;
  try {
    if (v instanceof Error || isNativeError(v)) return '!' + told(v.name + ':' + v.message);
    if (ArrayBuffer.isView(v)) return v.constructor?.name + '<' + shown(new Bytes(sameNaN(v).buffer)) + ';' + v.byteLength + '>';
    if (v instanceof Map) { t = 'M'; apply(eachPair, v, [ (x, k) => { if (t.length < 200) t += text(k, d + 1) + '=' + text(x, d + 1) + ','; }]); return t; }
    if (v instanceof Set) { t = 'S'; apply(eachOne, v, [ (x) => { if (t.length < 200) t += text(x, d + 1) + ','; }]); return t; }
    const list = isArray(v), names = ownKeys(v);
    t = list ? '[' + v.length + ':' : '{';
    for (let i = 0; i < names.length && i < 30; i++) {
      if (list && names[i] === 'length') continue;
      const p = describe(v, names[i]);
      t += (typeof names[i] === 'symbol' ? 'sym' : names[i]) + (p.get || p.set ? '~' : (p.writable ? ':' : '!') + text(p.value, d + 1)) + ',';
    }
    return t + (list ? ']' : '}');
  } catch (e) { return '?' + e?.name; }
};
// (V8 says in some places which of two things is wrong with a buffer, and calls an index behind the end of one that was cut a TypeError the first time)
const told = (t) => (has(t, 'Atomics.') || has(t, 'Invalid atomic access') ? 'no such place' : has(t, 'on a detached') ? 'detached' : has(t, ' is not iterable') ? 'not iterable' : has(t, ' argument must be ') ? 'wrong argument' : t);
const has = (t, w) => { for (let i = 0; i + w.length <= t.length; i++) { let k = 0; while (k < w.length && t[i + k] === w[k]) k++; if (k === w.length) return true; } return false; };
const shown = (b) => { let t = ''; for (let i = 0; i < b.length && i < 24; i++) t += b[i] + ','; return t; };
const eachPair = Map.prototype.forEach, eachOne = Set.prototype.forEach, is = Object.is, isArray = Array.isArray, ownKeys = Reflect.ownKeys, describe = Object.getOwnPropertyDescriptor, define = Object.defineProperty, apply = Reflect.apply, join = Array.prototype.join, code = String.prototype.charCodeAt, write = fs.writeSync, setProto = Object.setPrototypeOf, protoOf = Object.getPrototypeOf, drop = Reflect.deleteProperty, sliced = Array.prototype.slice;
// (what a program changes for all, and how it was)
let undo = [];
const swap = (o, k, d) => { define(undo, undo.length, { value: [o, k, describe(o, k)] }); define(o, k, { configurable: true, enumerable: false, ...('value' in d ? { writable: true } : {}), ...d }); };
const zone = process.env.TZ;
const back = () => { if (process.env.TZ !== zone) { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; } for (let i = undo.length - 1; i >= 0; i--) { const o = undo[i][0], k = undo[i][1], d = undo[i][2]; try { if (d) define(o, k, d); else if (k === protoOf) setProto(o, undo[i][3]); else drop(o, k); } catch { /* what a deed made for good stays */ } } undo = []; };
const reproto = (o, p) => { define(undo, undo.length, { value: [o, protoOf, undefined, protoOf(o)] }); setProto(o, p); };
const ArrayStep = protoOf([][Symbol.iterator]()), MapStep = protoOf(new Map()[Symbol.iterator]()), SetStep = protoOf(new Set()[Symbol.iterator]()), TextStep = protoOf(''[Symbol.iterator]()), Typed = protoOf(Uint8Array.prototype), GenStep = protoOf((function* () {}).prototype);
const makeFar = () => vm.runInNewContext('({ list: [7, 8, 9], obj: { x: 70, y: 71 }, map: new Map([["x", 1]]), fn: (v) => [v], re: /b/g, Array, bytes: new Int32Array(8), ' +
  'Object, String, Map, Function, global: globalThis, Kin: class Kin { constructor(v) { this.x = v; } up(v) { return this.x + v; } get got() { return this.x; } }, run: (t) => (0, eval)(t), sees: (o) => [o.x, o.got, o.nothing], ups: (o, v) => o.up(v), all: (l) => { let t = ""; for (const v of l) t += v + ","; return t; }, ' +
  'at: (l, i) => l[i], maps: (l, v) => l.map((e) => [e, v]).length, names: (o) => { let t = ""; for (const k in o) t += k; return t; }, puts: (o, v) => { o.nothing = v; return o.nothing; }, floors: (v) => Math.floor(v), says: (o) => \`\${o}\`, has: (o) => "nothing" in o, calls: (f, v) => f.call(null, v) })');
// (a context that stays while others come and go)
const older = makeFar();
let far = null, newFar = false;
let fuse = 0, deed = null, now = null;
let hits = 0;
const hit = () => { hits++; if (fuse > 0 && --fuse === 0) deed(now); return 1; };
let up = 1;
// (objects that a caller takes apart at once are never made in machine code)
const pairOf = (a, b) => ({ x: a + b, y: a - b });
function halves(a, b) { const l = (a >>> 0) + (b >>> 0); return { x: (a + b + ((l / 2 ** 32) | 0)) | 0, y: l | 0 }; }
function pairSeen(o, v, h) { return { x: o.x, y: h * v, z: o.got }; }
function pairLate(a, h) { const t = a[0]; const r = +h; return { x: t, y: a[0] + r }; }
function pairWhen(a, b) { if (a > b) return { x: b, y: a }; return { x: a, y: b }; }
const pairs = (o, i) => { const p = { x: o.x, y: i }; return p; };
class More extends Map { at(k) { return this.get(k); } }
class Row extends Array { last() { return this[this.length - 1]; } }
// (with --realms: one script whose function runs in three contexts by turns, \`step\` calls in each, or in a new one each time. Each has machine code of its own for it.)
const helpers = new vm.Script('const pairOf = ' + pairOf + ', pairs = ' + pairs + ';' + halves + pairSeen + pairLate + pairWhen);
const shared = (source, step, fresh) => {
  const script = new vm.Script('(' + source + ')'), all = [];
  const make = () => { const c = vm.createContext(); helpers.runInContext(c); return script.runInContext(c); };
  for (let k = 0; k < 3; k++) all[k] = make();
  let calls = 0;
  const f = (w, i, text) => { const k = (calls / step | 0) % 3; if (fresh && calls >= step && calls % step === 0) all[k] = make(); calls++; return all[k](w, i, text); };
  f.source = source;
  return f;
};
const tag = Object.prototype.toString;
// (V8 leaves built-in functions, whose place is \`<anonymous>\`, out of a trace once their caller is optimised)
const lines = (e, most = 6) => { const l = e.stack.split('\\n'); let t = ''; for (let i = 1; i < l.length && most > 0; i++) { if (l[i].endsWith(' (<anonymous>)')) continue; const m = /^    at (?:new )?([\\w$.<>]+)(?: \\[as \\w+\\])? \\(/.exec(l[i]); t += (m ? m[1] : '-') + ','; most--; } return t; };
function world(k) {
  class Base {
    #p = 4;
    constructor(v) { this.x = v; this.y = 'y' + k; }
    up(v) { return this.x; }
    get got() { return this.x; }
    set put(v) { this.y = v; }
    hidden() { return this.#p; }
    addHidden(v) { this.#p += v; return this.#p; }
    static make(v) { return new this(v); }
  }
  class Kid extends Base {
    z = 3;
    constructor(v) { super(v); this.n = 0; }
    up(v) { return super.up(v) + 1; }
    get got() { return super.got; }
    name() { return 'kid'; }
  }
  let c1 = 1, c2 = 'c';
  const mine = (n) => ({ i: 0, [Symbol.iterator]() { return this; }, next() { return { value: this.i++, done: this.i > n }; }, return() { this.i = 0; return {}; } });
  const w = {
    Base, Kid, o: new Kid(1), o2: new Kid(2), q: { x: 5, y: 6 }, few: { x: 1, y: 'two', z: null, w: 4 },
    a: [1, 2, 3, 4, 5, 6], d: [1.5, 2.5, 3.5, 4.5], l: ['a', 'b', 'c', 'd'], objs: [{ x: 1 }, { x: 2 }, { x: 3 }], e: [],
    t: new Int32Array(new ArrayBuffer(64, { maxByteLength: 256 })), u: Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8), f: new Float64Array(new ArrayBuffer(64), 8, 4), b: Buffer.from(Uint8Array.from('buffered text', (c) => c.charCodeAt(0)).buffer),
    dv: new DataView(new ArrayBuffer(32, { maxByteLength: 64 })), m: new Map([['x', 1], ['y', 2], [1, 'one']]), s: new Set(['x', 1, 2]), str: 'abcdbcd', key: 'x', re: /b(c)/g,
    fn: (v) => [v], sum(a, b) { return a + b + (this === undefined ? 0 : 1); }, given(a, b) { a = 9; return arguments.length + arguments[0] + (arguments[1] ?? 0); }, inc() { return ++c1; }, read() { return c2; }, setc(v) { c1 = v; c2 = v; },
    *gen(v) { yield 1; yield v; yield 3; }, bound: null, big: 5n, list: { *[Symbol.iterator]() { yield* w.a; } }, mine, own: mine(4), more: new More([['x', 1]]), row: Row.of(1, 2, 3), when: new Date(86400000 * k + 5), nums: { 1: 'one', 5: 'five', x: 2 }, texts: ['1', '-2', '3.5', '0x10', '', 'x'],
    h: { valueOf() { return hit(); }, toString() { hit(); return '1'; }, get x() { return hit(); }, go(v) { return hit(); } },
    p: new Proxy({ x: 1 }, { get(t, k) { hit(); return t[k] ?? 1; } }),
  };
  for (let i = 0; i < 16; i++) w.t[i] = i * 3;
  w.em = new EE();
  w.em.on('one', (v) => { w.seen = v; });
  w.em.on('two', function (v) { this.n = v; });
  w.em.on('two', (v) => { w.seen = [v]; });
  w.bigs = [2n ** 90n + 1n, -(2n ** 130n), 7n, 2n ** 64n - 1n];
  w.far = far;
  if (newFar) { w.kin = new far.Kin(4); w.mix = Object.setPrototypeOf({ x: 6 }, far.obj); }
  w.older = older;
  w.f.fill(2.5);
  w.dv.setInt32(4, 77);
  w.bound = w.sum.bind(w.q, 1);
  return w;
}
const out = (t) => write(1, t + '\\n');
const only = (n, f, turns, at, wait, deeds) => {
  const source = f.source ?? S(f);
  newFar = has(source + deeds, 'far') || has(source, 'kin') || has(source + deeds, 'mix');
  if (newFar) far = makeFar();
  const w = now = world(n % 3);
  hits = 0;
  let hash = 0, tail = '', again = 0;
  const say = (t) => { if (again || tail) { if (tail.length < 1500) tail += t + ' '; } for (let i = 0; i < t.length; i++) hash = (hash * 31 + apply(code, t, [i])) | 0; };
  for (let i = 0; i < turns + 6; i++) {
    fuse = 0;
    for (let k = 0; k < deeds.length; k++) if (i === turns + k * 2) { fuse = at; deed = deeds[k]; again = 1; }
    if (i === turns) tail = ' ';
    let r;
    try { r = f(w, i, text); } catch (e) { r = e; }
    say(typeof r === 'string' ? r : text(r));
    if (w.a.length > 200 || w.m.size > 200) { try { w.a.length = 3; w.m.clear(); } catch {} }
  }
  back();
  let state = hits + ' ' + (w.seen ?? '');
  for (const k of ['o', 'q', 'few', 'a', 'd', 'l', 't', 'u', 'm', 's']) state += text(w[k]) + ' ';
  out(n + ' ' + hash + tail + '| ' + state);
};
`;

// ---------------------------------------------------------------- what functions do
// H: a number behind which the hook may be, I: an index, V: a value, O: an object of the class, A: an array, T: a typed array

const HOOKS = ['+h', '+h', 'h.x', 'h.go()', 'h.go(1)', '(h * 1)', '(h | 0)', 'p.x', '(h < 5 ? 1 : 2)', '`${h}`.length', '(-h + 2)', '((h == 1) | 0)', 'Number(h)', '[...`${h}`].length'];
const FORMS = {
  objects: [
    'O.x', 'O.y', 'O.z', 'O.up()', 'O.up(H)', 'O.got', '(O.x = V)', '(O.put = V)', '(O.n = H)', '(O.x += H)', 'O.x + H + O.x', '[O.x, H, O.x, O.y]', 'O[key]', '(O[key] = V)', '[O[key], H, O[key]]', "('x' in O)", 'O.hidden()', 'O.addHidden(H)', '(O.n++)',
    'O instanceof Kid', 'O instanceof Base', 'new Kid(V).x', 'new Kid(H).got', 'Kid.make(V).z', '({ ...q }).x', '({ ...q, y: H, ...few })', 'Object.assign({}, q).y', 'Object.assign({ x: H }, q)', 'Object.keys(q).length', 'Object.values(few)', 'Object.entries(q)',
    '(({ x, ...r }) => r)(few)', '(({ x = H, y }) => [x, y])(q)', "O.hasOwnProperty('x')", "Object.hasOwn(q, 'x')", '(() => { let n = 0; for (const k in few) n += k.length + H; return n; })()', '(() => { let n = ""; for (const k in q) n += k + q[k]; return n; })()',
    '(q.x = V)', 'q.x + H + q.x', '(q.x += H, q.x)', '[q.x, q.y, H, q.x, q.y]', 'objs[I].x', '(objs[I].x = V)', '[objs[0].x, H, objs[0].x]', 'O.name()', '[O.name(), H, O.name()]', '[O.up(), H, O.up()]', '[O.got, H, O.got]', 'JSON.stringify(q)', '(q.fresh = V)', '(delete q.fresh)', 'typeof O.x',
    '({ x: O.x, y: H, z: O.x })', '(() => { const r = { x: q.x, y: H }; return r.x + r.y; })()', '(() => { const { x, y } = q; H; const { x: z } = q; return [x, y, z]; })()', 'O?.x', 'O.none?.()', '(O.n ??= V)', 'Object.is(O.x, q.x)', 'few.z?.x', 'O.up.call(q, H)', '(O.y === q.y)',
    'Reflect.get(O, key)', 'Reflect.has(O, key)', "Object.getPrototypeOf(O) === Kid.prototype", 'O.toString()', 'O.constructor === Kid', '`${O.x}:${O.y}`',
  ],
  arrays: [
    'A[I]', 'A[I]', 'A.length', '(A[I] = V)', '[A[I], H, A[I]]', 'A[0] + H + A[1]', '(A[I] += H)', '(a[H] = V)', 'A[H]', 'A.push(V)', 'A.push(H, A.length)', '(A[A.length] = V)', 'A.pop()', 'A.shift()', 'A.slice(I)', 'A.slice(H, 3)', 'A.slice(0, H)', 'a.concat(d)', 'a.concat(H, l)', 'A.indexOf(V)', 'A.includes(V, H)',
    'A.at(H)', 'A.at(-1)', 'A.map((v) => [v, H])', 'A.map((v, i) => A[i])', '(() => { let n = 0; A.forEach((v, i) => { n += H + i; }); return n; })()', 'a.reduce((x, y) => x + y, H)', 'A.filter((v) => H && v)', 'A.filter(Boolean)', '[...A, H, ...A]', '[a[0], H, a[1]]', "A.join('')", 'Math.max(...a)', 'Math.min(...d, H)', 'A.splice(1, H, V)', 'A.splice(H, 1)', 'A.fill(H, 1, 3)', 'A.unshift(V)',
    'a.sort((x, y) => x - y)', 'a.sort((x, y) => H * x - y)', 'A.toSorted()', 'A.flat()', 'A.flatMap((v) => [v, H])', 'Array.from(A)', 'Array.from(A, (v) => [v, H])', 'Array.from({ length: H }, (v, i) => i)', 'Array.from(A.entries())', '(() => { const [x, , y = H, ...z] = A; return [x, y, z]; })()', '(() => { let n = ""; for (const v of A) n += v + H; return n; })()',
    '(() => { let n = 0; for (let j = 0; j < A.length && j < 9; j++) { n += H; if (A[j] === undefined) n += 100; } return n; })()', '(() => { let n = 0; for (let j = 0; j < a.length && j < 9; j++) n += a[j]; return n; })()', '(() => { let n = ""; for (let j = 0; j < 4; j++) { n += A[j]; H; n += A[j]; } return n; })()', '(() => { let n = 0; for (const [i, v] of A.entries()) n += i + H; return n; })()',
    'A.reverse()', 'A.with(1, H)', 'A.find((v) => H > 1)', 'A.some((v) => H > 1)', 'A.every((v) => H)', 'A.findLast((v, i) => H && i < 2)', 'A.lastIndexOf(V)', 'A.copyWithin(0, H)', 'Array.isArray(A)', 'A.concat([H], [A[0]])', '[A.length, H, A.length]', '(() => { const r = []; for (let j = 0; j < 5; j++) { r.push(j); r[j] += H; } return r; })()', '(A.length = 4)', 'Object.keys(A).length', 'A.keys().next().value', '`${A}`',
    '(() => { const r = [0, 0, 0]; for (let j = 0; j < 3; j++) { r[j] = A[j]; H; r[j] = [r[j], A[j]]; } return r; })()', '(() => { let n = 0; for (const x of objs) { n += x.x; H; n += x.x; } return n; })()',
  ],
  bytes: [
    'T[I]', '(T[I] = V)', '(T[I] = h)', '[T[I], H, T[I]]', '(T[I] += H)', 'T.length', 'T.byteLength', 'T.byteOffset', '[T.length, H, T.length]', 'T.subarray(H, 4).length', 'T.slice(H).length', 'T.slice(0, H)', 'T.fill(H)', 'T.fill(h)', 'T.fill(7, h)', 'T.fill(7, 0, h)', 't.set(a, H)', 't.set([H, 2])', 'T.set([h, 2, h])', 'u.set(u.subarray(0, 3), h)', 'T.indexOf(V)', 'T.includes(undefined, h)', 'T.indexOf(1, h)',
    'new Uint8Array(t.buffer, H, 4).length', 'new Uint8Array(T).length', 'new Int32Array(t.buffer).length', 'T.copyWithin(h, 1)', 'T.at(h)', 'T.join()', "T.join(h)", 'T.map((v) => v + H)', 'T.reduce((x, y) => x + y, H)', '(() => { let n = 0; for (const v of T) n += v + H; return n; })()', '(() => { let n = 0; for (let j = 0; j < T.length; j++) { n += T[j]; H; T[j] = j; } return n; })()', '(() => { let n = 0; for (let j = 0; j < 8; j++) { n += T[j] | 0; if (j === 3) H; n ^= T[j]; } return n; })()',
    'dv.getInt32(h)', 'dv.getInt32(4)', 'dv.getFloat64(8)', '(dv.setInt32(h, V), 1)', '(dv.setInt32(4, h), 1)', '(dv.setFloat64(0, h), 1)', '(() => { try { return dv.byteLength; } catch { return 0; } })()', '[dv.getInt32(4), H, dv.getInt32(4)]', '(dv.setUint8(1, H), dv.getUint16(0, true))', 'dv.getInt32(4, h)', "b.toString('latin1', h, 6)", 'b.readUInt32LE(H)', '[b[0], H, b[0]]', 'b.equals(u)', "b.write('abc', H)", 'Buffer.from(u).length', 'b.subarray(H).length', "b.indexOf('t', h)", 'b.compare(u)', "Buffer.concat([b, u]).length", "b.toString('hex')", 'Buffer.alloc(H * 4, 1)',
    'Atomics.load(t, H)', 'Atomics.add(t, 1, h)', 'Atomics.store(t, h, 5)', 'T.sort()', 'T.toReversed().length', 'T.with(1, h)', '[...T].length', 'T.every((v) => H)', 'Array.from(T).length', 'T.lastIndexOf(3, h)', 'T.findIndex((v) => v === 1 + H)', 'Uint8Array.from(T).length', 'structuredClone(u).length', 'T.buffer.byteLength', 'Math.max(...T)', '(f[I] = V, f[I])', '[f[1], H, f[1]]', 'String.fromCharCode(...u)',
  ],
  pairs: [
    '({ x: r8, y: r9 } = pairOf(q.x, H), [r8, r9])', '({ x: r8, y: r9 } = pairOf(i, 2), [r8, r9])', '({ x: r8, y: r9 } = pairOf(r8, r9), [r8, r9])', '({ x: r8, y: r9 } = halves(q.x, q.y), [r8, r9])', '({ x: r8, y: r9 } = halves(r8, H), [r8, r9])', '({ x: r8, y: r9 } = pairSeen(O, V, h), [r8, r9])', '({ x: r8, z: r9 } = pairSeen(O, i, h), [r8, r9])',
    '({ x: r8, y: r9 } = pairLate(a, h), [r8, r9])', '({ x: r8, y: r9 } = pairWhen(q.x, H * 7), [r8, r9])', 'pairs(O, i).x', 'pairs(O, H).y', '({ x: r8, y: r9 } = pairs(O, V), [r8, r9])', 'pairOf(H, V).y', '({ x: h * 1, y: O.x }).x', '({ x: r8, y: r9 = H } = { x: O.x, y: undefined }, [r8, r9])', '([r8, r9] = [r9, r8], [r8, r9])', '([r8, r9] = [O.x, H], [r8, r9])', '([r8, , r9] = a, [r8, r9])', 'pairOf(...a).x',
    '({ x: r8 = H, none: r9 = a[0] } = q, [r8, r9])', '({ x: r8, ...r9 } = few, [r8, r9])', '({ x: O.x, y: q.y } = pairOf(i, H), [O.x, q.y])', '({ x: a[0], y: a[1] } = pairOf(i, H), [a[0], a[1]])', '({ x: r8, y: r9 } = pairLate([O.x, H], h), [r8, r9])', '(r8 = i, r9 = H, r8 + r9 + (r8 = V, r8) + r9)', '((r8 = i | 0) + (r8++) + H + r8)',
  ],
  newest: [
    'tag.call(O)', 'tag.call(V)', 'tag.call(A)', 'tag.call(m)', 'when.getTime()', 'when.getUTCDay()', '[when.getTime(), H, when.getTime()]', '(when.setTime(H), +when)', '+when', '`${+when}`', 'when.toISOString()', 'more.at(key)', '[more.get(key), H, more.get(key)]', 'more.size', 'new (more.constructor)([[1, 2]]).size', 'row.last()', 'row.map((v) => v + H).last?.()', 'row.slice(0, H).constructor.name', 'new (row.constructor)(H).length',
    '+texts[I]', 'Number(texts[I])', 'parseInt(texts[I], 10)', 'parseFloat(texts[i % 6])', 'texts[i % 6] * 1', 'texts.map(Number)', "nums['1']", 'nums[H]', 'nums[I]', 'nums[texts[0]]', "a['1']", 'a[texts[0]]', '(nums[H + 3] = V)', '(() => { let n = ""; for (const k in nums) { n += k + H + nums[k]; } return n; })()', '(() => { let n = ""; for (const k in A) { n += k + H + A[k]; } return n; })()', 'Object.keys(nums)', 'Object.entries(nums)', '(() => { let n = ""; for (const [k, v] of Object.entries(few)) n += k + v + H; return n; })()', 'Object.entries(few).map(([k, v]) => [k, H, v])', "Object.fromEntries([['x', H], ['y', V]])", 'Object.fromEntries(Object.entries(q))',
    '[...mine(3)]', '(() => { let n = 0; for (const v of mine(5)) { n += v * H; if (v === 3) break; } return n; })()', '(() => { let n = ""; for (const v of own) n += v + H; own.i = 0; return n; })()', '(() => { const [x, y] = mine(3); return [x, H, y]; })()', 'own.next()', 'a.values().next()', 'a.values().map((v) => v + H).toArray()', 'a.values().filter((v) => H).take(2).toArray()', 'a.values().reduce((x, y) => x + y, H)', 'Array.from(a.keys())', 'a.entries().toArray().length', "(() => { const it = a[Symbol.iterator](); it.next(); H; return [it.next().value, it.next().done]; })()", "(() => { const it = m.entries(); it.next(); H; return it.next(); })()", "(() => { const it = str.matchAll(/b(.)/g); const x = it.next().value?.[1]; H; return [x, it.next().value?.[1], it.next().done]; })()",
    "(() => { let n = ''; for (const { index, 1: x } of str.matchAll(/b(.)/g)) n += index + x + H; return n; })()", 'str.matchAll(re).next().value?.index', "Array.from(str.matchAll(re), (x) => x[0] + H)", 'a.flatMap((v) => (v > H ? [v, v] : []))', 'a.flatMap((v) => v)', 'a.splice(1, 1).length', 'a.splice(0, 1, H)', 'a.splice(H, 0, V)', '(big * big)', '(big ** 40n)', '((big ** 40n + BigInt(h)) % 1000007n)', '(big ** 30n / (big ** 28n + BigInt(h)))', '((big ** 50n >> 60n) & 0xffffffffffffffffffffn)', '(-(big ** 33n) | 12345678901234567890n)', '(big << BigInt(H * 70))', '(big ** 30n > 1e20)', '(big ** 30n).toString(16)', "BigInt('123456789012345678901234567890')", 'BigInt.asUintN(70, -(big ** 5n))', '(big ** 41n === big ** 41n)', '(big += 0n, big)',
    '(function () { return given.apply(this, arguments); })(1, H)', '(function () { return [...arguments, H]; })(1, V)', '(function () { return Array.prototype.slice.call(arguments, H); })(1, V, 3)', '(function () { const r = []; for (let j = 0; j < arguments.length; j++) r.push(arguments[j]); return r; })(1, H, V)', '(function (x) { x = H; return arguments[0]; })(O.x)', '((x) => { try { return h.x + x; } finally { x = O.x; } })(V)', 'new (function (v) { this.v = v; this.h = H; })(V)', 'new (function (v) { this.v = v; return H ? { v } : 0; })(V).v', 'Math.max(...a, ...d)', 'str[H]', 'str.charAt(H)', "str.charCodeAt(100)", 'l.join(`${h}`)', "l.join('-')", 'l.includes(str[1])', 'l.indexOf(str[H])', 'str.split(/c/)', '`${null}${undefined}${true}${H}`', 'typeof V', 'Symbol.iterator in A',
  ],
  idioms: [
    "em.emit('one', H)", "em.emit('one', V, H)", "em.emit('two', H)", "em.emit('none', H)", "[em.emit('one', i), H, em.emit('one', i)]", "[em.emit('two', i), H, em.emit('two', i), em.n]", "em.listenerCount('one')", "(em.once('one', (v) => H), em.emit('one', 1))",
    'deep(a, [1, 2, 3, 4, 5, 6])', 'deep(q, { x: 5, y: 6 })', 'deep(o, o2)', 'deep(O, { x: H })', 'deep(m, new Map(m))', 'deep([...a, H], [...a, 1])', 'deep(h, h)', 'deep(when, new Date(when))', 'deep(d, d.slice())', 'deep([q, H, q], [q, 1, { ...q }])',
    'when.getDate()', '[when.getHours(), H, when.getHours()]', 'when.getFullYear()', 'new Date(2020, H, 3).getTime()', 'new Date(H, 1).getDay()', '[new Date(86400000 * i).getHours(), H, new Date(86400000 * i).getHours()]', "new Date('2020-05-05T05:05').getTime()", '(when.setHours(H), when.getHours())', 'when.getTimezoneOffset()', 'when.toString().length',
    'bigs[I] * bigs[0]', 'bigs[I] + BigInt(H)', 'bigs[I] * bigs[1] % bigs[0]', 'bigs[I] & bigs[3]', '(bigs[0] ^ bigs[I]) >> 3n', 'BigInt.asUintN(64, bigs[I] * bigs[I])', 'BigInt.asIntN(h, bigs[I])', 'bigs[I] < H', 'bigs[I] == H', '`${bigs[I]}`', 'bigs[I] - big', '-bigs[I]', '(bigs[I] = BigInt(H), bigs[I])', 'bigs[0] / bigs[I]',
    'b.readBigInt64LE(H)', 'b.readUInt32BE(h)', 'b.indexOf(h)', "b.includes('f', H)", 'b.fill(h, 1, 3)[2]', 'Buffer.from(u.buffer, H).length', 'b.equals(b.subarray(0))', 'b.subarray(H).length', "b.toString('latin1', H, 5)",
    'new More([[H, 1]]).size', '(() => { class K extends Map { a = H; } return new K().a; })()', '(() => { class K extends Array { b = H; } const k = new K(); k.push(1); return k.length; })()', '(() => { class K extends Base { c = H; } return new K(V).x; })()', 'new Row().length', 'new More().size',
    'a.flatMap((v) => (v > 2 ? [] : [v, H]))', 'A.splice(H, 1)', 'A.splice(1, 1, V)', 'A.splice(0, H)', 'A.filter(Boolean)', '[H, 0, null, 1].filter(Boolean)', 'Array.from(m.values())', 'Array.from(m.values(), (v) => [v, H])', 'new Set(mine(3)).size', 'Array.from(gen(H))', 'Object.fromEntries(m)', "Object.fromEntries([['x', H], ['y', 1]])",
    'a.values().next().value', '(() => { const it = a.values(); const x = it.next().value; H; return [x, it.next().value]; })()', '(() => { const it = str[Symbol.iterator](); it.next(); H; return it.next(); })()', '(() => { const it = m.keys(); H; return [it.next(), it.next()]; })()',
    '(function () { return Array.prototype.slice.call(arguments, H); })(1, 2, 3)', '(function () { return Array.from(arguments, (v) => [v, H]); })(1, h)', '(function (x) { arguments[0] = H; return x; })(5)', "(function () { 'use strict'; arguments[0] = H; return arguments.length; })(5)", '(function () { return arguments[H]; })(1, 2)',
    "str.charCodeAt(I + 50)", "str.localeCompare('abce')", "str.localeCompare(`${h}`)", "o['1' + H]", "e[String(H)]", "nums['' + H]", "(nums['1' + I] = H, nums['11'])", '(O[I] = V, O[I])', '(q[7] = H, q[7])', '(() => { let n = ""; for (const k in A) { n += k; H; } return n; })()', '(() => { let n = ""; for (const k in o) { n += k + H; } return n; })()',
    'far.fn(H)', 'far.list.map((v) => [v, H])', 'far.list[I]', 'far.obj.x', '[...far.list, H]', 'far.list instanceof Array', 'far.list.concat(a)', 'a.concat(far.list)', "far.map.get('x')", 'new far.Array(H).length', "str.replace(far.re, 'z')", 'far.bytes[I]', '(far.bytes[I] = h)', 'Array.isArray(far.list)', 'far.fn.call(q, H)', 'Reflect.construct(Array, [H], far.Array).length',
    "eval('H')", "(0, eval)('1 + 1')", "(() => { if (H > 5) return 0; eval('var str = 5'); return str; })()", "(() => { const f = () => str; eval(i % 3 === 2 ? 'var str = H' : ''); return f(); })()", "new Function('x', 'return x + 1')(H)", "eval('(v) => v + a[0]')(H)", 'typeof none', 'typeof none + H + typeof none', '(() => { try { return none; } catch (e) { return e.name; } })()',
  ],
  others: [
    'm.get(key)', 'm.get(V)', 'm.set(key, V).size', 'm.has(H)', 'm.size', "m.delete('x')", '[m.get(key), H, m.get(key)]', '[...m.keys()].length', '[...m]', '(() => { let n = ""; for (const [k, v] of m) { n += k + H; if (n.length > 40) break; } return n; })()', '(() => { let n = ""; m.forEach((v, k) => { n += k + H; }); return n; })()', 's.add(V).size', 's.has(H)', '[...s]', '(() => { let n = ""; for (const k of s) { n += k + H; if (n.length > 40) break; } return n; })()', 's.size', 'Array.from(m.values())', 'new Map(m).size', 'new Set(a).size', 'new Set([H, 1]).size', 's.delete(H)', 's.union?.(new Set([7])).size', 'Object.fromEntries(m)', "Map.groupBy(a, (v) => v > H).size",
    'str.charCodeAt(h)', 'str[I]', 'str.slice(h)', 'str + h', 'h + str', "str.indexOf('b', h)", "str.replace('b', () => H)", "str.replace(/b/g, () => H)", "str.replace(/b(c)/, '[$1]')", "str.split('')", "str.split('b', h)", 're.exec(str)?.[1]', '(re.lastIndex = 0, re.test(str))', '(re.lastIndex = h, re.exec(str)?.index)', '[...str.matchAll(/b/g)].length', '(() => { let n = 0; for (const x of str.matchAll(/b./g)) n += x.index + H; return n; })()', 'str.match(/[bc]/g)', "str.padStart(h * 9, 'x')", 'str.at(h)', "str.startsWith('b', h)", 'str.substring(h, 3)', '`a${h}b${O.x}`', 'String(h)', 'parseInt(h)', 'Number(h)', 'Math.max(h, 1)', 'Math.min(1, 2, h)', 'Math.floor(h)', 'h ** 2', 'h | 0', '(() => { let n = ""; for (const x of str) n += x + H; return n; })()', 'str.length + H + str.length', 'str.repeat(h)', "str.search('d')", '[...str]', 'str.codePointAt(h)', 'Math.abs(h)', 'Math.imul(h, 3)', 'Math.hypot(h, 4)', 'str.localeCompare(l[0])', 'str.concat(h)', 'str === l[1]', 'str < h', '(big + 1n)', '(big * BigInt(h))', 'BigInt.asIntN(8, big)', 'BigInt(h)', 'parseFloat(h)', "Number('1' + h)", 'l[0] + H + l[1]', 'isNaN(h)', 'Math.round(d[0] + H)', "'x'.concat(str, h)", 'str.trim().length', 'str.toUpperCase()', 'd[1].toFixed(h)', 'a[1].toString(16)', 'str.lastIndexOf(l[1], h)',
    'fn(H)', 'fn.call(q, H)', 'sum(H, 2)', 'sum.apply(q, a)', 'sum.apply(q, [H, 1])', 'sum(...a)', 'sum.call(H, 1, 2)', 'bound(H)', 'given(1, H)', 'given(H)', 'given(...a)', 'Reflect.apply(sum, q, a)', '[...gen(H)]', '(() => { let n = 0; for (const v of gen(2)) n += v + H; return n; })()', 'gen(1).next().value', '[...list]', 'inc()', '[inc(), H, inc()]', '[read(), H, read()]', 'up', '(up = V)', '[up, H, up]', '(up += H)', '(() => { let v = O.x; const f = () => v; H; v = q.x; return [f(), v]; })()', '(() => { try { return O.up(H); } catch (e) { return e.name; } finally { H; } })()', '(function () { arguments[0] = H; return arguments[0] + arguments.length; })(O.x, 2)', '(function (x) { H; return [x, arguments[0], arguments.length]; })(...a)', '((x, ...r) => r.length + H)(...a)', 'fn(...l, H)', 'fn(fn(H))', 'Function.prototype.call.call(sum, q, 1, H)', 'sum.bind(q, H)(2)', '(() => { switch (O.x) { case 1: return "one" + H; case H: return "h"; default: return "other"; } })()', 'new (class { v = H; w = O.x; })().w', 'O.up?.(H)', 'eval("O.x + H")', 'eval("var made = H; made + 1")', '(() => { const l1 = [1, 2, 3], l2 = l1; H; l2.push(4); return l1.length; })()',
  ],
};
const VALUES = ['i', 'i', '1', '2.5', "'text'", 'undefined', 'null', 'H', 'a[0]', 'O.x', '-0', '{ x: i }', 'NaN', '2147483647', "'x'", '3n', 'true', '[i]', 'str', 'i / 2'];

// ---------------------------------------------------------------- what may happen to the world

const same = (list, deeds) => list.flatMap((n) => deeds.map((d) => d.replaceAll('$', n)));
const VALUED = ["'text'", '1.5', 'undefined', '{ x: 9 }', 'null', '-0', '4n', '2 ** 40', '() => 8'];
const DEEDS = {
  objects: [
    ...same(['w.o.x', 'w.o.y', 'w.o.n', 'w.q.x', 'w.q.y', 'w.few.x', 'w.objs[0].x', 'w.objs[1]'], VALUED.map((v) => `$ = ${v}`)),
    ...same(['w.o', 'w.q', 'w.few', 'w.objs[0]'], ['delete $.x', "define($, 'x', { get() { return 'got'; }, configurable: true })", "define($, 'x', { value: 'fixed', writable: false })", 'Object.freeze($)', 'Object.seal($)', 'Object.preventExtensions($)', 'setProto($, { up() { return "other"; }, get got() { return "g"; }, set put(v) {} })', 'setProto($, null)', 'for (let i = 0; i < 40; i++) $["k" + i] = i', 'delete $.y; $.y = 1', 'delete $.x; $.x = 1', '$.up = () => "own"', '$.up = 5', "define($, 'x', { enumerable: false })", "define($, 'fresh', { set(v) {}, configurable: true })", '$[Symbol.toPrimitive] = () => 3', '$.hasOwnProperty = () => "mine"', '$.toString = () => "T"', '$.constructor = 1', '$.x = $', 'setProto($, w.p)', "setProto($, new Proxy({}, { get(t, k) { return typeof k === 'string' ? k : undefined; }, has() { return true; } }))"]),
    ...same(['w.Kid.prototype', 'w.Base.prototype'], ["swap($, 'up', { value() { return 'new up'; } })", "swap($, 'up', { value: 5 })", "swap($, 'up', { get() { return () => 'from getter'; } })", 'delete $.up', "swap($, 'got', { get() { return 'new got'; } })", "swap($, 'got', { value: 'plain' })", "swap($, 'put', { set(v) { this.y = [v]; } })", "swap($, 'put', { value: 1, writable: false })", "swap($, 'x', { get() { return 'px'; } })", "swap($, 'x', { set(v) { this.caught = v; } })", "swap($, 'n', { value: 3, writable: false })", "swap($, 'fresh', { set(v) {} })", 'setProto($, { up: () => "root" })', 'setProto($, null)', "swap($, 'name', { value: () => 'renamed' })", '$.z = 8', 'Object.freeze($)', 'for (let i = 0; i < 40; i++) $["k" + i] = i']),
    "define(w.Kid, Symbol.hasInstance, { value: () => true, configurable: true })", 'w.Kid.prototype.constructor = 1', 'setProto(w.Kid, class { constructor(v) { this.x = "parent"; } get got() { return 1; } })', 'setProto(w.Kid, Function.prototype)', "swap(w.Base, 'make', { value: () => ({ z: 'made' }) })", 'w.Kid.make = () => ({ z: 5 })',
    "swap(Object.prototype, 'fresh', { set(v) {} })", "swap(Object.prototype, 'fresh', { value: 1, writable: false })", "swap(Object.prototype, 'none', { value: () => 'some' })", "swap(Object.prototype, 'x', { get() { return 'op'; } })", "swap(Object.prototype, 'hasOwnProperty', { value: () => 'all' })", "swap(Object, 'keys', { value: () => [1] })", "swap(Object, 'assign', { value: () => ({ y: 'as' }) })", "swap(Reflect, 'get', { value: () => 'rg' })", "swap(Object.prototype, 'toJSON', { value: () => 'json' })", "swap(Object.prototype, 'y', { value: 'inherited' })", "swap(Object.prototype, Symbol.toPrimitive, { value: () => 7 })", 'w.key = "y"', "setProto(w.q, far.obj)", 'w.o.addHidden("t")', 'w.o.hidden.call(w.o2)',
  ],
  arrays: [
    ...same(['w.a', 'w.a', 'w.a', 'w.d', 'w.l', 'w.objs', 'w.e'], ['$.length = 0', '$.length = 1', '$.length = 2', '$.push(7, 8, 9, 10, 11, 12, 13, 14)', '$[1] = "s"', '$[1] = { x: 5 }', '$[0] = -0', '$[1] = undefined', '$[0] = 1.25', '$[2] = 4n', 'delete $[1]', 'delete $[0]', "define($, 1, { get() { return 'el'; }, configurable: true })", "define($, 0, { value: 'ro', writable: false })", 'Object.freeze($)', 'Object.seal($)', 'Object.preventExtensions($)', "define($, 'length', { writable: false })", 'setProto($, null)', 'setProto($, { map: () => "m", push: () => "p", [Symbol.iterator]: function* () { yield 5; } })', 'setProto($, far.Array.prototype)', '$[1000] = 1', '$[100000] = 1', '$[-1] = 1', '$.extra = 1', '$.map = () => "own map"', '$.push = () => "own push"', '$[Symbol.iterator] = function* () { yield "own"; }', '$.constructor = { [Symbol.species]: function (n) { return { made: n }; } }', '$.constructor = 1', '$[Symbol.isConcatSpreadable] = false', '$.length = 0; $.push("x")', '$.shift()', '$.splice(1, 2)', '$.sort(() => -1)', '$.unshift(0)', '$.reverse()', 'while ($.length) $.pop()', '$.fill()', '$[1] = $', '$.at = () => "own at"', 'setProto($, new Proxy(Array.prototype, {}))', '$.length = 0; $.length = 6']),
    "swap(Array.prototype, 1, { value: 'proto el' })", "swap(Array.prototype, 0, { get() { return 'proto get'; } })", "swap(Array.prototype, 1, { set(v) {} })", "swap(Object.prototype, 2, { value: 'far el' })", "w.a.length = 0; swap(Array.prototype, 0, { value: 'proto el' })", 'delete w.a[1]; swap(Array.prototype, 1, { value: "behind hole" })', "w.a.length = 1; swap(Array.prototype, 1, { set(v) {} })",
    ...same(['push', 'pop', 'shift', 'slice', 'map', 'forEach', 'concat', 'indexOf', 'includes', 'at', 'join', 'filter', 'sort', 'reduce', 'entries', 'keys', 'values', 'splice', 'fill', 'unshift', 'flat', 'flatMap'], ["swap(Array.prototype, '$', { value() { return 'new $'; } })", "swap(Array.prototype, '$', { get() { return () => 'got $'; } })"]),
    "swap(Array.prototype, Symbol.iterator, { value: function* () { yield 'proto step'; } })", "swap(ArrayStep, 'next', { value() { return this.over ? { done: true } : (this.over = true, { value: 'stepped', done: false }); } })", "swap(Array, 'from', { value: () => 'from' })", "swap(Array, Symbol.species, { get() { return undefined; } })", "swap(Array, Symbol.species, { get() { return class extends Array {}; } })", "swap(Array.prototype, 'constructor', { value: 5 })", "swap(Array.prototype, Symbol.isConcatSpreadable, { value: false })", "swap(Array.prototype, 'toString', { value: () => 'ats' })", "swap(Array, 'isArray', { value: () => 5 })", "swap(Array.prototype, 'length', { value: 0 })", 'w.a = far.list', "swap(ArrayStep, 'return', { value() { return {}; } })", "swap(Array.prototype, Symbol.unscopables, { value: null })",
  ],
  bytes: [
    ...same(['w.t', 'w.t', 'w.t', 'w.dv'], ['$.buffer.resize(0)', '$.buffer.resize(4)', '$.buffer.resize(8)', '$.buffer.resize(12)', '$.buffer.resize(64)', '$.buffer.resize(0); $.buffer.resize(64)', '$.buffer.resize(4); $.buffer.resize(32)', '$.buffer.transfer()', '$.buffer.transferToFixedLength()']),
    ...same(['w.u', 'w.f', 'w.t', 'w.dv'], ['structuredClone($.buffer, { transfer: [$.buffer] })', '$.buffer.transfer(16)', '$.x = 1', 'setProto($, null)', 'setProto($, { fill: () => "f", length: 3, getInt32: () => "gi" })', "define($, 'length', { value: 2, configurable: true })", "define($, 'byteLength', { value: 2, configurable: true })", '$.fill = () => "own fill"', '$.set = () => "own set"', '$.getInt32 = () => "own get"', '$.constructor = { [Symbol.species]: function (n) { return new Uint8Array(20); } }', '$.constructor = 1', 'Object.preventExtensions($)', '$.slice = () => [1]', '$[Symbol.iterator] = () => [1, 2][Symbol.iterator]()']),
    ...same(['fill', 'set', 'slice', 'subarray', 'indexOf', 'map', 'at', 'join', 'copyWithin', 'reduce', 'sort'], ["swap(Typed, '$', { value() { return 'new $'; } })"]),
    ...same(['length', 'byteLength', 'byteOffset', 'buffer'], ["swap(Typed, '$', { get() { return 3; } })", "swap(Int32Array.prototype, '$', { value: 2 })", "swap(DataView.prototype, '$', { get() { return 4; } })"]),
    "swap(DataView.prototype, 'getInt32', { value: () => 'gi' })", "swap(DataView.prototype, 'setInt32', { value: () => 'si' })", "swap(Typed, Symbol.iterator, { value: function* () { yield 9; } })", "swap(Int32Array, 'from', { value: () => [1] })", "swap(Atomics, 'load', { value: () => 'al' })", "swap(Typed, 'constructor', { value: 5 })", 'w.t.fill(-1)', 'w.f[1] = NaN', "swap(ArrayBuffer.prototype, 'byteLength', { get() { return 5; } })", 'setProto(w.t, Uint8Array.prototype)', 'setProto(Int32Array.prototype, null); setProto(Int32Array.prototype, Typed)', "swap(Uint8Array, Symbol.species, { get() { return Uint16Array; } })", "swap(protoOf(Uint8Array), Symbol.species, { get() { return undefined; } })",
  ],
  pairs: [
    'w.q.x = "text"', 'w.q.x = 2 ** 31', 'w.q.x = 0.5', 'w.q.x = 4294967295', 'w.q.y = undefined', 'w.a[0] = "t"', 'w.a[0] = 1.5', 'w.a.length = 0', 'w.o.x = 5n', "define(w.o, 'x', { get() { hits += 10; return 'got'; }, configurable: true })", "define(w.q, 'x', { get() { hits += 10; return hits; }, configurable: true })", "swap(w.Kid.prototype, 'got', { get() { hits += 100; return hits; } })", 'throw new Error("half way")', "swap(Object.prototype, 'x', { set(v) { hits += 1000; } })", "swap(Object.prototype, 'none', { get() { return ++hits; } })", 'Object.freeze(w.o)', 'Object.freeze(w.a)', "swap(Array.prototype, Symbol.iterator, { value: function* () { yield 'proto step'; } })", 'globalThis.gc?.()',
  ],
  newest: [
    ...same(['w.when', 'Date.prototype'], ["swap($, 'getTime', { value: () => 'gt' })", "swap($, 'valueOf', { value: () => 'vo' })", "swap($, Symbol.toPrimitive, { value: () => 8 })", "swap($, 'setTime', { value: () => 'st' })", 'swap($, Symbol.toStringTag, { value: "Tag" })']), 'w.when.setTime(NaN)', 'w.when.setTime(-1)', 'setProto(w.when, null)',
    ...same(['w.o', 'w.a', 'Object.prototype', 'Array.prototype', 'Map.prototype', 'Number.prototype', 'String.prototype', 'w.Kid.prototype'], ["swap($, Symbol.toStringTag, { value: 'Tag' })", "swap($, Symbol.toStringTag, { get() { hits++; return 'T' + hits; } })"]), "swap(Object.prototype, 'toString', { value: () => 'ots' })",
    'w.own.next = () => ({ done: true })', 'w.own.next = 5', "w.own.next = function () { return { get done() { hits++; return true; } }; }", 'w.own.return = null', "w.own.next = () => 1", 'w.own.i = 2', "swap(ArrayStep, 'next', { value: () => ({ done: true, value: 'an' }) })", "swap(protoOf(ArrayStep), 'map', { value: () => ({ toArray: () => 'ta' }) })", "swap(protoOf(ArrayStep), Symbol.iterator, { value: () => [3][Symbol.iterator]() })", "swap(protoOf('a'.matchAll(/a/g)), 'next', { value: () => ({ done: true }) })", "swap(String.prototype, 'matchAll', { value: () => [] })", "swap(RegExp.prototype, 'exec', { value() { hits++; return null; } })", 'w.re.lastIndex = 3', "swap(RegExp.prototype, 'flags', { get() { return 'g'; } })",
    "setProto(w.more, Map.prototype)", "swap(protoOf(w.more), 'get', { value: () => 'mg' })", "setProto(w.row, Array.prototype)", "swap(protoOf(w.more), 'at', { value: () => 'ma' })", "setProto(w.more.constructor, Set); setProto(w.more.constructor, Map)", 'w.more.clear()', 'w.row.length = 0', "define(w.row, 'constructor', { value: undefined, configurable: true })",
    'w.nums[1] = "ONE"', 'delete w.nums[1]', 'w.nums[0] = "zero"', "define(w.nums, 1, { get() { hits++; return 'g1'; }, configurable: true })", 'Object.freeze(w.nums)', "swap(Object.prototype, 1, { value: 'p1' })", "swap(Object.prototype, 4, { set(v) { hits++; } })", "swap(Object.prototype, 'seenIn', { value: 1, enumerable: true })", 'w.nums.later = 5', 'delete w.nums.x', 'delete w.few.w', 'w.few.more = 1', "define(w.few, 'w', { enumerable: false })", 'delete w.a[5]', "swap(Object, 'entries', { value: () => [['e', 1]] })", "swap(Object, 'fromEntries', { value: () => 'fe' })", "w.texts[0] = 'text'", "w.texts[0] = ' 7 '", 'w.texts[0] = 3', 'w.texts[0] = { toString() { hits++; return "2"; } }', "swap(globalThis, 'Boolean', { value: () => false })", "w.str = 'other'", 'w.big = 5', "swap(BigInt.prototype, 'toString', { value: () => 'bts' })", "swap(BigInt, 'asUintN', { value: () => 'au' })", "swap(BigInt.prototype, Symbol.toPrimitive, { value: () => 1n })",
    'w.seen = lines(new Error())', 'w.seen = lines(new Error())', 'w.seen = lines(new Error())', "w.seen = text(w.again?.arguments?.length)", 'w.seen = text(w.given.caller === null)', 'Error.stackTraceLimit = 3; w.seen = lines(new Error(), 1); Error.stackTraceLimit = 10', 'try { null.x } catch (e) { w.seen = lines(e); }',
  ],
  others: [
    'w.m.clear()', "w.m.delete('x')", "w.m.set('x', 'new')", 'for (let i = 0; i < 50; i++) w.m.set("m" + i, i)', "w.m.delete('x'); w.m.set('x', 5)", 'w.m.get = () => "own get"', 'setProto(w.m, null)', 'setProto(w.s, { has: () => "h", add() { return this; }, size: 9 })', 'w.s.clear()', 'w.s.delete(1); w.s.add(1)', 'for (let i = 0; i < 50; i++) w.s.add("m" + i)', 'w.m[Symbol.iterator] = function* () { yield [1, 2]; }',
    ...same(['Map', 'Set'], ["swap($.prototype, 'get', { value: () => 'new get' })", "swap($.prototype, 'has', { value: () => 'new has' })", "swap($.prototype, 'size', { get() { return 77; } })", "swap($.prototype, Symbol.iterator, { value: function* () { yield [1, 2]; } })", "swap($.prototype, 'set', { value() { return this; } })", "swap($.prototype, 'add', { value() { return this; } })", "swap($.prototype, 'keys', { value: () => [1] })", "swap($.prototype, 'values', { value: () => [1] })", "swap($.prototype, 'forEach', { value: () => 'fe' })", "swap($.prototype, 'delete', { value: () => 'del' })", "swap($Step, 'next', { value: () => ({ done: true }) })", "swap(globalThis, '$', { value: class { size = 'fake'; } })"]),
    ...same(['charCodeAt', 'slice', 'indexOf', 'replace', 'split', 'match', 'matchAll', 'at', 'startsWith', 'substring', 'padStart', 'trim', 'concat', 'toString', 'valueOf', 'localeCompare', 'codePointAt', 'search', 'lastIndexOf'], ["swap(String.prototype, '$', { value() { return 'new $'; } })"]),
    "swap(String.prototype, Symbol.iterator, { value: function* () { yield 'it'; } })", "swap(TextStep, 'next', { value: () => ({ done: true }) })", "swap(String.prototype, 1, { value: 'p' })", "swap(String.prototype, 100, { value: 'p' })", "swap(String.prototype, Symbol.replace, { value: () => 'sr' })", "swap(String.prototype, Symbol.split, { value: () => 'ss' })", "swap(Object.prototype, Symbol.split, { value: () => 'os' })",
    "swap(RegExp.prototype, 'exec', { value: () => null })", "swap(RegExp.prototype, 'test', { value: () => 'tested' })", "swap(RegExp.prototype, Symbol.replace, { value: () => 'rr' })", "swap(RegExp.prototype, Symbol.matchAll, { value: () => [{ index: 1 }] })", "swap(RegExp.prototype, 'flags', { get() { return ''; } })", "swap(RegExp.prototype, 'global', { get() { return false; } })", 'w.re.lastIndex = 5', 'w.re.exec = () => ["own", "o"]', "define(w.re, 'lastIndex', { writable: false })", 'w.re.compile("c")', "swap(RegExp.prototype, Symbol.match, { value: () => 'mm' })", "swap(RegExp.prototype, 'unicode', { get() { hit(); return true; } })", "swap(RegExp, Symbol.species, { get() { return undefined; } })",
    ...same(['max', 'min', 'floor', 'abs', 'imul', 'round', 'hypot'], ["swap(Math, '$', { value: () => 'new $' })"]), "swap(globalThis, 'Math', { value: { max: () => 'M', min: () => 'm', floor: () => 'f', abs: () => 'a' } })", "swap(globalThis, 'parseInt', { value: () => 'pi' })", "swap(globalThis, 'Number', { value: () => 'num' })", "swap(globalThis, 'String', { value: () => 'str' })", "swap(globalThis, 'BigInt', { value: () => 3n })", "swap(globalThis, 'Object', { value: { assign: () => 'oa', keys: () => 'ok', prototype: Object.prototype } })", "swap(globalThis, 'Array', { value: { from: () => 'af', isArray: () => 'ia' } })", "swap(globalThis, 'Buffer', { value: { from: () => 'bf', alloc: () => 'ba', concat: () => 'bc' } })", "swap(Number.prototype, 'toFixed', { value: () => 'tf' })", "swap(Number.prototype, 'toString', { value: () => 'ts' })", "swap(Number.prototype, 'x', { get() { return this + 1; } })", "swap(Boolean.prototype, 'up', { value: 1 })", "swap(globalThis, 'NaN2', { value: 1 })", "swap(BigInt, 'asIntN', { value: () => 'as' })",
    "swap(Function.prototype, 'call', { value: () => 'call' })", "swap(Function.prototype, 'apply', { value: () => 'apply' })", "swap(Function.prototype, 'bind', { value: () => () => 'bind' })", 'w.fn.call = () => "own call"', 'w.sum.apply = () => "own apply"', 'setProto(w.sum, null)', 'setProto(w.fn, { call: () => "other call" })', "swap(Function.prototype, Symbol.hasInstance, { value: () => 5 })", "swap(Reflect, 'apply', { value: () => 'ra' })", "swap(GenStep, 'next', { value: () => ({ done: true, value: 'gn' }) })", "swap(GenStep, Symbol.iterator, { value: () => [4, 5][Symbol.iterator]() })", "swap(protoOf(GenStep), Symbol.iterator, { value: () => [6][Symbol.iterator]() })", "swap(w.gen.prototype, 'next', { value: () => ({ done: true, value: 'own next' }) })", 'w.gen.prototype = null', 'w.fn = far.fn', 'w.sum.prototype = 1',
    'w.setc("text")', 'w.setc(2.5)', 'w.setc(2 ** 31 - 1)', 'w.setc(undefined)', 'w.setc({ x: 1 })', 'up = "text"', 'up = 2147483647', 'up = {}', 'up = 0.5', 'throw new RangeError("hook")', 'throw 5', 'globalThis.gc?.()', 'let k = []; for (let i = 0; i < 3000; i++) k.push({ i }); k = null; globalThis.gc?.()', 'for (let i = 0; i < 30; i++) { class X { up() { return i; } } new X().up(); }', 'vm.runInNewContext("[1, 2, 3].map((x) => x + 1)")', "vm.runInThisContext('var late' + (undo.length) + ' = 1')", 'hits += 5', 'deed = (w) => { w.a.length = 0; w.o.x = "second"; }; fuse = 1', 'const f = w.again; if (f) f(w, 0, text)', 'const f = w.again, d = deed; if (f) { deed = () => { w.a[1] = "deep"; }; fuse = 1; f(w, 0, text); }',
  ],
};
DEEDS.idioms = [
  "w.em.removeAllListeners('one')", "w.em.on('one', (v) => { w.seen = 'late' + v; })", "w.em.off('two', w.em.listeners('two')[0])", "w.em._events = {}", "w.em.emit = () => 'own emit'", "swap(EE.prototype, 'emit', { value: () => 'new emit' })", 'setProto(w.em, null)', "w.em.on('newListener', () => { w.seen = 'nl'; })", 'w.em.setMaxListeners(1)', "swap(Object.prototype, 'none', { value: () => { w.seen = 'proto'; } })",
  "process.env.TZ = 'Asia/Tokyo'", "process.env.TZ = 'America/New_York'", "process.env.TZ = 'Pacific/Apia'", 'delete process.env.TZ', 'w.when.setTime(NaN)', 'w.when.setTime(1e12)', "swap(Date.prototype, 'getDate', { value: () => 'gd' })", "swap(Date.prototype, 'getHours', { value: () => 'gh' })", 'setProto(w.when, {})', "swap(globalThis, 'Date', { value: class { getDay() { return 'd'; } getTime() { return 't'; } getHours() { return 'h'; } } })",
  'w.bigs[0] = 5', 'w.bigs[1] = 0n', 'w.bigs[2] = 2n ** 300n', 'w.bigs = [1n]', "swap(BigInt, 'asUintN', { value: () => 'au' })", "swap(BigInt.prototype, 'toString', { value: () => 'bt' })", "swap(globalThis, 'BigInt', { value: Object.assign(() => 3n, { asUintN: () => 4n, asIntN: () => 5n }) })", "swap(BigInt.prototype, Symbol.toPrimitive, { value: () => 'bp' })",
  "swap(Buffer.prototype, 'readBigInt64LE', { value: () => 'rb' })", "swap(Buffer.prototype, 'indexOf', { value: () => 'bi' })", 'setProto(w.b, Uint8Array.prototype)', "swap(Buffer, 'from', { value: () => 'bf' })", 'w.b.fill = () => "own fill"', 'w.b.fill(0)',
  'reproto(More, Set)', 'reproto(More.prototype, Set.prototype)', 'reproto(Row, Object)', 'reproto(w.Kid, Map)', "swap(Map.prototype, 'set', { value() { hits += 5; return this; } })", "swap(Map.prototype, 'set', { value: null })", "swap(globalThis, 'Map', { value: Set })", "swap(globalThis, 'Array', { value: function () { this.fake = 1; } })", "swap(Base, Symbol.species, { value: Array })".replace('Base', 'Array'), "swap(Map, Symbol.species, { value: Set })",
  "swap(globalThis, 'Boolean', { value: () => true })", "swap(Array, 'from', { value: () => 'af' })", "swap(Object, 'fromEntries', { value: () => 'fe' })", "swap(MapStep, 'next', { value: () => ({ done: true }) })", "swap(ArrayStep, 'next', { value: () => ({ value: 'an', done: false }) })".replace('done: false', 'done: true'), "w.a.constructor = { [Symbol.species]: function (n) { return { made: n }; } }", "swap(Array, Symbol.species, { value: undefined })",
  "swap(Object.prototype, 50, { value: 'fifty' })", "swap(Object.prototype, 11, { set(v) { hits += 3; } })", "swap(Object.prototype, 1, { get() { return 'one'; } })", "swap(Array.prototype, 7, { value: 7, enumerable: true })", "swap(Object.prototype, 'listed', { value: 7, enumerable: true })", 'delete w.nums[1]', 'Object.freeze(w.nums)', "define(w.nums, '11', { get() { return 'g11'; } })", "swap(String.prototype, 'localeCompare', { value: () => 'lc' })",
  'far.list.length = 1', 'far.list.length = 1; far.list.push(5, 6)', "swap(far.Array.prototype, 'map', { value: () => 'far map' })", "swap(far.Array.prototype, 'concat', { value: () => 'far concat' })", "swap(far.Array.prototype, 1, { value: 'far 1' })", 'setProto(far.list, Array.prototype); setTimeout(() => {}, 0)', 'define(far.obj, "x", { get() { return "far x"; }, configurable: true })', "swap(far.Array.prototype, Symbol.iterator, { value: function* () { yield 'far'; } })", 'far.obj.x = 1.5', 'setProto(w.a, far.Array.prototype)',
  "vm.runInThisContext('var none = 5')", "define(globalThis, 'none', { get() { hits++; return 'gn'; }, configurable: true })", 'delete globalThis.none', "swap(globalThis, 'eval', { value: () => 'ev' })", "swap(globalThis, 'Function', { value: () => () => 'fu' })", "(0, eval)('var none = \"evaled\"')", 'w.str = 5', "w.key = 'y'",
];
const PARTS = Object.keys(FORMS);
// With --realms: code of several contexts that works with each other's objects, while any of them, or a new one, changes its built-ins. (Not among the others, so that their seeds stay.)
const SEERS = ['sees($)', 'ups($, H)', 'names($)', 'puts($, V)', 'says($)', 'has($)'], LISTERS = ['all($)', 'at($, I)', 'maps($, H)', 'has($)', 'says($)'], CONTEXTS = ['far', 'far', 'older'];
const PLACES = ['far', 'far', 'older', 'here'], NEW_ONES = ['Array.prototype.foo = 1; Object.prototype.bar = 2', 'Function.prototype.toString = () => 1; Array.toString = 5', 'Object.prototype.nothing = 5; Object.prototype.up = () => 9', 'Array.prototype.map = 5; Array.prototype[Symbol.iterator] = null',
  'Promise.prototype.then = null; Math = null', 'String.prototype.slice = () => 5; [1, 2].map(String); delete Array.prototype.map', 'Object.setPrototypeOf(Array.prototype, { x: 1 }); class A { up() {} } for (let i = 0; i < 90; i++) new A().up()'];
const REALMS = args.includes('--realms');
if (REALMS) {
  FORMS.realms = [
    ...CONTEXTS.flatMap((c) => [...['O', 'kin', 'mix', 'far.obj', 'older.obj', 'q'].flatMap((o) => SEERS.map((f) => `${c}.${f.replace('$', o)}`)), ...['A', 'far.list', 'older.list'].flatMap((l) => LISTERS.map((f) => `${c}.${f.replace('$', l)}`)), `${c}.floors(H)`, `${c}.calls(fn, H)`]),
    ...['kin', 'mix', 'far.obj', 'older.obj', 'O'].flatMap((o) => [`${o}.x`, `${o}.nothing`, `${o}.got`, `${o}.up(H)`, `[${o}.nothing, H, ${o}.nothing]`, `(${o}.nothing = V, ${o}.nothing)`, `('nothing' in ${o})`, `\`\${${o}}\``, `(() => { let t = ''; for (const k in ${o}) t += k; return t; })()`, `({ ...${o} }).nothing`]),
    ...['far.list', 'older.list'].flatMap((l) => [`${l}.map((v) => [v, H])`, `[...${l}, H]`, `${l}[H + 5]`, `${l}.concat(a)`, `${l}.join('-')`, `(() => { let t = ''; for (const v of ${l}) t += v + H; return t; })()`, `${l}.nothing`]),
    'far.fn.call(q, H)', 'older.fn.call(q, H)', 'new far.Kin(V).up(H)', 'new older.Kin(V).got', 'far.map.get(key)', 'far.global.Math.floor(H)', 'older.global.Math.floor(H)',
  ];
  const OF = ['Object.prototype', 'Object.prototype', 'Array.prototype', 'Kin.prototype', 'Function.prototype', 'String.prototype'];
  const WHAT = ["'nothing', { value: 'n' }", "'nothing', { get() { return 'g'; } }", "'nothing', { set(v) {} }", "'nothing', { value: 1, enumerable: true }", "'x', { value: 'px' }", "'up', { value: () => 'pu' }", "'got', { value: 'pg' }", "'map', { value: () => [1] }", "Symbol.iterator, { value: function* () { yield 'step'; } }", "'toString', { value: () => 'ts' }",
    "'call', { value: () => 'call' }", "'join', { value: () => 'joined' }", "6, { value: 'six' }", "'concat', { value: () => 'co' }", "Symbol.toPrimitive, { value: () => 'prim' }"];
  DEEDS.realms = [
    ...PLACES.flatMap((c) => OF.flatMap((o) => WHAT.map((d) => c === 'here' ? `swap(${o.startsWith('Kin') ? 'far.' : ''}${o}, ${d})` : `swap(${c}.${o}, ${d})`))),
    // (by code of that context, with the functions of it; the older one stays, and gets no more than swap can take back)
    ...OF.flatMap((o) => WHAT.map((d) => `far.Kin.define = 1; far.run('(K) => { const Kin = K; Object.defineProperty(${o}, ${d.replaceAll("'", '"').replace(/ }$/, ', configurable: true }')}); }')(far.Kin)`)),
    ...NEW_ONES.flatMap((t) => [`vm.runInNewContext(${JSON.stringify(t)})`, `vm.runInNewContext(${JSON.stringify(t)}); swap(older.Object.prototype, 'nothing', { value: 'both' })`, `{ const c = makeFar(); c.run(${JSON.stringify(t)}); w.far = c; }`]),
    'setProto(w.mix, older.obj)', 'setProto(w.mix, w.o)', 'setProto(w.kin, older.Kin.prototype)', 'setProto(far.obj, w.o)', 'setProto(w.o, far.obj)', 'setProto(far.Kin.prototype, older.Kin.prototype)', 'setProto(far.obj, new older.Kin(3))', 'reproto(older.Kin.prototype, far.obj)', 'reproto(older.Array.prototype, far.Object.prototype)',
    "swap(far.global, 'Math', { value: { floor: () => 'fm' } })", "swap(older.global, 'Math', { value: { floor: () => 'om' } })", "swap(older.global.Math, 'floor', { value: () => 'of' })", "far.run('Math.floor = () => 5')", 'delete far.Array.prototype.map', "delete far.Kin.prototype.up", "delete far.Kin.prototype.up; far.Object.prototype.up = () => 'late'",
    "w.far = null; far = null; globalThis.gc?.(); for (let i = 0; i < 9; i++) far = makeFar(); w.far = far", "far.Object.prototype.nothing = 1; delete far.Object.prototype.nothing", "for (let i = 0; i < 5; i++) { older.Object.prototype.nothing = i; w.o.nothing; delete older.Object.prototype.nothing; }",
  ];
  PARTS.splice(0, PARTS.length, 'realms', 'realms', 'realms', 'realms', 'objects', 'arrays');
}

class Case {
  constructor(r) {
    this.r = r;
    const kind = r.of(PARTS), of = () => r.chance(0.75) ? kind : r.of(PARTS), n = 1 + r.int(4), lines = [];
    const strict = r.chance(0.3) ? "'use strict'; " : '', loop = r.chance(0.6), inner = r.int(6);
    const forms = Array.from({ length: n }, () => this.fill(r.of(FORMS[of()])));
    if (n > 1 && r.chance(0.5)) forms[n - 1] = forms[0];
    if (!forms.some((f) => /\bh\b|\bp\b/.test(f)) || r.chance(0.25)) forms.splice(r.int(n), 0, r.of(HOOKS));
    forms.forEach((f, i) => lines.push(r.chance(0.12) ? `try { r${i} = ${f}; } catch (e) { r${i} = e; }` : r.chance(0.1) ? `if (${r.of(['i > 0', 'q.x', 'O.x === 1', 'a.length > 2'])}) r${i} = ${f}; else r${i} = ${this.fill(r.of(FORMS[of()]))};` : `r${i} = ${f};`));
    const names = forms.map((_, i) => `r${i}`), end = `text([${names.join(', ')}])`;
    // (half of the time what happens in a function of its own, which becomes a part of this one)
    const body = lines.join(' ').replaceAll('O.', 'o.').replaceAll(/\bO\b/g, 'o');
    const helper = r.chance(0.3) ? `const part = (i, r = 0) => { let ${names.join(', ')}; ${body} return [${names.join(', ')}]; }; ` : '';
    this.text = `function (w, i, text) { ${strict}const { ${this.names(body)} } = w; w.again = again${loop ? ', most = 3' : ''}; let all = '', r8 = 1, r9 = 2${helper ? '' : `, ${names.join(', ')}`}; ${helper}${loop ? 'for (let i = 0; i < most; i++) { ' : ''}${helper ? 'all += text(part(i));' : `${body} all += ${end};`}${loop ? ' }' : ''} return all; }`
      .replace('w.again = again, most = 3;', 'const most = 3;').replace(' w.again = again;', '');
    if (inner === 0) this.text = this.text.replace(' = w; ', ' = w; w.again ??= arguments.callee; ').replace("'use strict'; ", '');
    this.turns = r.of([4, 20, 20, 60, 60, 60, 400]);
    if (REALMS && r.chance(0.5)) { this.shared = `${r.of([1, 1, 3, 12, 45, 130])}, ${r.chance(0.4)}`; if (this.turns > 60) this.turns = 1300; }
    this.at = r.of([1, 1, 1, 2, 2, 3, 4, 7]);
    this.deeds = Array.from({ length: r.chance(0.35) ? 2 : 1 }, () => r.of(DEEDS[r.chance(0.8) ? kind : r.of(PARTS)]));
    // (Node's Buffer is written with these getters, ours is not)
    if (/\bb\b|Buffer/.test(body)) this.deeds = this.deeds.map((d) => (/^swap\(Typed, '(length|byte|buffer)/.test(d) ? 'w.t.fill(-1)' : d));
  }
  names(body) { return ['Base', 'Kid', 'o', 'o2', 'q', 'few', 'a', 'd', 'l', 'objs', 'e', 't', 'u', 'f', 'b', 'dv', 'm', 's', 'str', 'key', 're', 'fn', 'sum', 'given', 'inc', 'read', 'gen', 'bound', 'big', 'list', 'mine', 'own', 'more', 'row', 'when', 'nums', 'texts', 'em', 'bigs', 'far', 'h', 'p', 'kin', 'mix', 'older'].filter((n) => new RegExp(`\\b${n}\\b`).test(body)).join(', '); }
  fill(form) {
    const r = this.r, hook = () => r.of(HOOKS);
    const O = r.chance(0.85) ? 'O' : 'o2', A = r.of(['a', 'a', 'a', 'd', 'l', 'objs', 'e']), T = r.of(['t', 't', 't', 'u', 'f', 'b']), I = r.of(['i % 4', '0', '1', '2', 'i % 3', '1', H(r)]);
    return form.replaceAll(/\bV\b/g, () => r.of(VALUES)).replaceAll(/\bO\b/g, O).replaceAll(/\bA\b/g, A).replaceAll(/\bT\b/g, T).replaceAll(/\bI\b/g, I).replaceAll(/\bH\b/g, () => r.chance(0.75) ? hook() : r.of(['1', 'i', '2']));
  }
}
const H = (r) => r.of(HOOKS);

const program = (seed) => {
  const r = new Random(seed), text = [HEAD];
  for (let n = 0; n < cases; n++) {
    let c = new Case(r);
    // (a script that says the name `eval` may do anything with its variables, so nothing is taken for certain about these: that is so in one of four programs)
    while (seed % 4 && /\beval\b/.test(c.text + c.deeds)) c = new Case(r);
    const line = `only(${n}, ${c.shared ? `shared(${JSON.stringify(c.text)}, ${c.shared})` : c.text}, ${c.turns}, ${c.at}, 0, [${c.deeds.map((d) => `function act(w) { ${d}; }`).join(', ')}]);\n`;
    if (!only || line.includes(only)) text.push(line);
  }
  return text.join('');
};

// ---------------------------------------------------------------- running

const run = (bin, file, env, flags = []) => new Promise((done) => {
  const to = `${file}.out`, fd = fs.openSync(to, 'w');
  const child = spawn(bin, [...flags, '--expose-gc', '--no-warnings', file], { env: { ...process.env, ...env }, stdio: ['ignore', fd, fd] });
  fs.closeSync(fd);
  let late = false;
  const timer = setTimeout(() => { late = true; child.kill('SIGKILL'); }, 60000);
  child.on('close', (status, signal) => {
    clearTimeout(timer);
    const out = fs.readFileSync(to, 'utf8');
    fs.rmSync(to);
    done({ out: `${out}end ${signal ?? status}`, lost: late || signal !== null });
  });
});
const MODES = [['always', 'always'], ['check', 'always,check'], ['warm', 'heat:40'], ['jit', ''], ['off', 'off']];
if (args.includes('--show')) { console.log(program(first)); process.exit(0); }
if (fs.existsSync(bode) && bode.startsWith(root)) expectSource();
expectJit(bode);
const dir = option('--keep', fs.mkdtempSync(path.join(os.tmpdir(), 'worldfuzz-')));
fs.mkdirSync(dir, { recursive: true });
let next = first, bad = 0;
const lost = [];
await Promise.all(Array.from({ length: jobs }, async () => {
  while (next < first + count) {
    const seed = next++, file = path.join(dir, `w${seed}.js`), source = program(seed);
    fs.writeFileSync(file, source);
    const right = self ? await run(bode, file, { BODE_JIT: 'off' }) : await run(node, file, {});
    // (without Node to compare with, it still has to say whether the program ends at all)
    if (right.lost) { if (self && !(await run(node, file, {})).lost) lost.push(`${seed} (off)`); else console.log(`seed ${seed}: Node did not finish`); continue; }
    const found = new Map();
    for (const [name, mode] of MODES) {
      if (self && mode === 'off') continue;
      const words = [mode, jit].filter(Boolean).join(','), r = await run(bode, file, { ...(words ? { BODE_JIT: words } : {}), ...(gc ? { BODE_GC: gc } : {}) });
      if (r.lost) lost.push(`${seed} (${name})`);
      if (r.out === right.out) continue;
      const x = right.out.split('\n'), y = r.out.split('\n');
      for (let i = 0; i < x.length || i < y.length; i++) {
        if (x[i] === y[i]) continue;
        const key = x[i]?.split(' ')[0] ?? 'end';
        if (!found.has(key)) found.set(key, { modes: [], x: x[i] ?? '', y: y[i] ?? '' });
        found.get(key).modes.push(name);
        if (y.length !== x.length && found.size > 3) break;
      }
    }
    if (!found.size) { fs.rmSync(file); continue; }
    bad++;
    for (const [n, { modes, x, y }] of [...found].slice(0, 12)) {
      let k = 0;
      while (k < x.length && x[k] === y[k]) k++;
      if (/^-?\d+$/.test(x.slice(x.indexOf(' ') + 1).split(' ')[0]) && k < 16) { const p = x.indexOf(' ', x.indexOf(' ') + 1), q = y.indexOf(' ', y.indexOf(' ') + 1); let j = 0; while (j < x.length - p && x[p + j] === y[q + j]) j++; k = p + j; }
      k = Math.max(0, k - 60);
      console.log(`seed ${seed}, case ${n}: ${modes.join(', ')}\n  ${source.split('\n').find((l) => l.startsWith(`only(${n},`))?.slice(0, 1200)}\n    ${self ? 'off ' : 'Node'} …${x.slice(k, k + 200)}\n    bode …${y.slice(k, k + 200)}`);
    }
  }
}));
if (!args.includes('--keep') && !bad) fs.rmSync(dir, { recursive: true });
if (lost.length) console.log(`LOST: ${lost.join(', ')}`);
console.log(`${count} programs of ${cases} cases, ${bad} with a difference${bad ? `, in ${dir}` : ''}`);
process.exit(bad || lost.length ? 1 : 0);
