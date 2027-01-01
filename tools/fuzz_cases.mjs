// What the fuzzers have in common that compare many small cases with Node, each a piece of JavaScript in a function of its own: apifuzz, cryptofuzz, syntaxfuzz and
// others. `compare` runs the cases of each seed in one process of Node and one of bode, prints one line for each case there, and groups what differs. A process that dies
// names the case at which it did, and the rest goes on in a new one.
//
// Options of all of them:
//   [--seed N] [--count N] [--cases N] [--jobs N] [--bin PATH] [--node PATH] [--gc MODE] [--jit MODE] [--case SEED:N] [--texts] [--show N] [--each N] [--only TEXT] [--ends]
// --case runs a single one and prints its source and both results; --texts also shows what differs in nothing but the text of an error;
// --ends counts and shows only what ends the process, or is WRONG whatever Node does: for runs that nobody reads unless they fail, as some differences stay.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..'), args = process.argv.slice(2);
export const option = (name, value) => { const i = args.indexOf(name); return i < 0 ? value : args[i + 1]; };

export class Random {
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

/** What each process has before the cases: `show` tells of values without running anything of theirs, `say` notes it, `r` calls a function and notes what it gives or throws. */
const HEAD = String.raw`'use strict';
const { getPrototypeOf, getOwnPropertyDescriptor, getOwnPropertyNames } = Object, { ownKeys } = Reflect, types = require('node:util').types, toS = Object.prototype.toString, U8 = Uint8Array, slice = Function.prototype.call.bind(String.prototype.slice);
const typedLength = Function.prototype.call.bind(getOwnPropertyDescriptor(getPrototypeOf(U8.prototype), 'length').get), mapEach = Function.prototype.call.bind(Map.prototype.forEach), setEach = Function.prototype.call.bind(Set.prototype.forEach), num = Function.prototype.call.bind(Date.prototype.getTime);
const reSource = (r) => { try { return String(Object.getOwnPropertyDescriptor(RegExp.prototype, 'source').get.call(r)); } catch { return '?'; } };
const bytes = Function.prototype.call.bind(getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get);
let budget = 0;
/** The name of the kind of error: that of the nearest prototype with one. */
const errorName = (v) => { for (let p = getPrototypeOf(v), i = 0; p && i < 9 && !types.isProxy(p); p = getPrototypeOf(p), i++) { const d = getOwnPropertyDescriptor(p, 'name'); if (d) return '' + show(d.value).replaceAll('"', ''); } return '?'; };
globalThis.show = (v, depth = 0) => {
  if (budget-- < 0) return '…';
  switch (typeof v) {
    case 'string': return v.length > 60 ? JSON.stringify(slice(v, 0, 30)) + '#' + v.length : JSON.stringify(v);
    case 'number': return Object.is(v, -0) ? '-0' : '' + v;
    case 'bigint': { const t = '' + v; return (t.length > 60 ? slice(t, 0, 30) + '#' + t.length : t) + 'n'; }
    case 'symbol': return String(v);
    case 'function': { const n = getOwnPropertyDescriptor(v, 'name'); return 'fn ' + (n && typeof n.value === 'string' ? n.value : '?'); }
    case 'object': break;
    default: return '' + v;
  }
  if (v === null) return 'null';
  if (types.isProxy(v)) return 'proxy';
  if (depth > 3) return '{…}';
  const go = (x) => show(x, depth + 1);
  if (types.isNativeError(v)) return errorName(v) + '<' + String(getOwnPropertyDescriptor(v, 'message')?.value) + '>';
  const own = (skip) => { let t = '', n = 0; for (const k of ownKeys(v)) { if (skip && typeof k === 'string' && (k === 'length' || skip === 1 && /^\d+$/.test(k))) continue; if (n++ > 12) { t += ' …'; break; } const d = getOwnPropertyDescriptor(v, k); t += ' ' + String(k) + (d.enumerable ? '' : '~') + (d.configurable ? '' : '!') + ('value' in d ? (d.writable ? '=' : ':') + go(d.value) : ' accessor'); } return t; };
  const p = getPrototypeOf(v), kind = p === null ? 'null' : getOwnPropertyDescriptor(p, 'constructor')?.value?.name ?? (typeof getOwnPropertyDescriptor(p, Symbol.toStringTag)?.value === 'string' ? getOwnPropertyDescriptor(p, Symbol.toStringTag).value : '-');
  const more = Object.isExtensible(v) ? '' : '|';
  if (types.isTypedArray(v)) { const n = typedLength(v); let t = ''; for (let i = 0; i < n && i < 20; i++) t += (i ? ',' : '') + v[i]; return kind + more + '(' + n + ')[' + t + ']' + own(1); }
  if (types.isAnyArrayBuffer(v)) { let n = -1; try { n = bytes(v); } catch { n = v.byteLength; } return kind + more + '(' + n + ')'; }
  if (Array.isArray(v)) { let t = '', n = v.length; for (let i = 0; i < n && i < 24; i++) { const d = getOwnPropertyDescriptor(v, i); t += (i ? ',' : '') + (d ? ('value' in d ? go(d.value) : 'accessor') + (d.writable === false ? ':' : '') : ''); } return kind + more + '(' + n + ')[' + t + ']' + own(1); }
  if (types.isMap(v)) { let t = ''; mapEach(v, (x, k) => { t += go(k) + '=>' + go(x) + ' '; }); return kind + '{' + t + '}' + own(); }
  if (types.isSet(v)) { let t = ''; setEach(v, (x) => { t += go(x) + ' '; }); return kind + '{' + t + '}' + own(); }
  if (types.isDate(v)) return 'Date(' + num(v) + ')' + own();
  if (types.isRegExp(v)) return '/' + reSource(v) + '/' + own();
  return kind + more + '{' + own() + '}';
};
globalThis.log = [];
globalThis.require = require;
globalThis.say = (...a) => { if (log.length < 60) { budget = 60; log.push(a.map((x) => show(x)).join(' ')); } };
/** Runs f and notes what it gives. */
globalThis.r = (f) => { let v; try { v = f(); } catch (e) { say('!', e); return undefined; } say(v); return v; };
/** A value that does something when it is converted. */
globalThis.ev = (act, v, how = 0) => { let done = false; const go = () => { if (!done) { done = true; act(); } return v; };
  return how === 0 ? { valueOf: go, toString: go } : how === 1 ? { [Symbol.toPrimitive](hint) { say(hint); return go(); } } : { get valueOf() { go(); return () => v; }, toString: () => v }; };
/** A function that does something at its n-th call. */
globalThis.cb = (act, f, n = 1) => { let i = 0; return function (...a) { if (++i === n) act(); if (i > 300) throw new Error('enough'); return f.apply(this, a); }; };
globalThis.px = (t, quiet) => new Proxy(t, quiet ? {} : new Proxy({}, { get(_, trap) { return (...a) => { say(trap, typeof a[1] === 'object' ? 0 : a[1]); return Reflect[trap](...a); }; } }));
globalThis.detach = (b) => { structuredClone(b, { transfer: [b] }); };
globalThis.churn = () => { const all = []; for (let i = 0; i < 300; i++) all.push({ i, t: 'x' + i }, [i, i + 0.5]); return all.length; };
globalThis.it = (list, act, at = 1) => ({ [Symbol.iterator]() { let i = 0; return { next(...a) { if (i === at) act(); return i < list.length ? { value: list[i++], done: false } : { value: 'end', done: true }; }, return(v) { say('return'); return {}; } }; } });
require('node:vm').runInThisContext(/*more*/);
process.on('unhandledRejection', (e) => { say('unhandled', e); });
(async () => {
  const fs = require('node:fs'), list = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), from = Number(process.argv[3] ?? 0);
  for (let i = from; i < list.length; i++) {
    log = [];
    let f;
    fs.writeSync(1, i + '\t');
    try { f = (0, eval)('(function () {' + list[i] + '\n})'); } catch (e) { say('source', e); }
    try { if (f) { const p = f(); if (p?.constructor === Promise) await Promise.race([p.catch((e) => say('!!', e)), new Promise((done) => setTimeout(done, 8000, 'late').unref())]); } } catch (e) { say('!!', e); }
    for (let k = 0; k < 6; k++) await null;
    await new Promise(setImmediate);
    fs.writeSync(1, log.join(' ; ').replace(/[\n\r\t]/g, ' ').slice(0, 6000) + '\n');
  }
})();
`;


/** `sources(seed, cases)` gives the texts of the cases. `head` comes before them, after HEAD. `env` is for both programs. `stays(source, node, bode)` says why a difference is
 * to be as it is, or nothing: those are counted apart, and are no failure. `again`: there is
 * chance in the cases themselves, so one that differs is done as many times again, and is only a finding when it differs each time.
 * `serious(node, bode)`: what is a finding if it was so once, whatever `stays` says. */
export async function compare({ name, sources: make, head = '', flags = [], env: more = {}, about = '', stays, again = 0, serious }) {
  const first = Number(option('--seed', 1)), count = Number(option('--count', 10)), cases = Number(option('--cases', 1000)), bode = path.resolve(option('--bin', path.join(root, 'bode'))), node = option('--node', process.execPath);
  const gc = option('--gc', ''), jit = option('--jit', ''), most = Number(option('--show', 40)), one = option('--case', ''), jobs = Number(option('--jobs', 2)), each = Number(option('--each', 1)), textsToo = args.includes('--texts');
  const sources = (seed) => make(seed, cases);
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), `${name}-`)), program = path.join(dir, 'run.js');
fs.writeFileSync(program, HEAD.replace('/*more*/', () => JSON.stringify(head)));
const env = (bin) => ({ ...process.env, TZ: 'UTC', ...more, ...(bin === bode ? { ...(gc && { BODE_GC: gc }), ...(jit && { BODE_JIT: jit }) } : {}) });
const run = (bin, file, from) => new Promise((done) => {
  const p = spawn(bin, ['--expose-gc', '--no-warnings', ...flags, program, file, String(from)], { env: env(bin), stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '', end;
  let last = Date.now();
  const timer = setInterval(() => {
    let pages = 0;
    try { pages = Number(fs.readFileSync(`/proc/${p.pid}/statm`, 'utf8').split(' ')[1]); } catch {}
    if (Date.now() - last > 10000) end ??= 'hangs';
    // (a text as long as a text can be, and its pieces, are more than 1 GB)
    if (pages * 4096 > 1600e6) end ??= 'takes more than 1.6 GB';
    if (end) p.kill('SIGKILL');
  }, 50);
  p.stdout.setEncoding('utf8').on('data', (t) => { out += t; last = Date.now(); });
  p.stderr.setEncoding('utf8').on('data', (t) => { err = (err + t).slice(-3000); });
  p.on('close', (code, signal) => { clearInterval(timer); done({ out, err, end: end ?? signal ?? code }); });
});
/** All lines, going on behind a case that ends the process. */
async function lines(bin, file, n) {
  const got = [];
  for (let from = 0; from < n;) {
    const { out, err, end } = await run(bin, file, from), list = out.split('\n');
    for (const l of list) { const t = l.indexOf('\t'); if (t > 0) { got[Number(l.slice(0, t))] = l.slice(t + 1); from = Number(l.slice(0, t)) + 1; } }
    if (end === 0) break;
    const rest = list.at(-1);
    if (!rest) { got[Math.min(from, n - 1)] ??= `ENDED ${end} ${err.trim()}`; from++; continue; }
    got[from - 1] = `ENDED ${end} ${err.trim().split('\n').slice(-6).join(' | ')}`;
  }
  return got;
}
if (one) {
  const [s, n] = one.split(':').map(Number), source = sources(s)[n], file = path.join(dir, 'one.json');
  fs.writeFileSync(file, JSON.stringify([source]));
  console.log(source);
  for (const bin of [node, bode]) console.log(`\n${bin === node ? 'Node' : 'bode'}: ${(await lines(bin, file, 1))[0]?.replaceAll(' ; ', '\n  ')}`);
  fs.rmSync(dir, { recursive: true });
  process.exit(0);
}
/** Whether two results only differ in the texts of errors. */
const plainText = (t) => t.replace(/<.*>$/, '<>');
const textOnly = (x, y) => x.length === y.length && x.every((t, i) => t === y[i] || (/^("!"|"!!"|\w*Error<)/.test(t) && plainText(t) === plainText(y[i])));
/** A case says so by itself; codes like ERR_SSL_WRONG_VERSION_NUMBER do not. */
const isWrong = (t) => /\bWRONG\b/.test(t ?? '');
const mask = (t) => t.replace(/-?\d+(\.\d+)?(e[+-]?\d+)?n?/g, '0').replace(/"(?:[^"\\]|\\.)*"(?!!)/g, (q) => (q === '"!"' || q === '"!!"' ? q : '""')).slice(0, 220);
const endsOnly = args.includes('--ends'), groups = new Map();
const ended = [];
const kept = new Map();
let different = 0, done = 0, texts = 0, broken = 0;
const work = async (seed) => {
  const list = sources(seed), file = path.join(dir, `${seed}.json`);
  fs.writeFileSync(file, JSON.stringify(list));
  const [a, b] = [await lines(node, file, list.length), await lines(bode, file, list.length)];
  const grave = (x, y) => y?.startsWith('ENDED') || isWrong(y) || (serious?.(x ?? '', y ?? '') ?? false);
  const reason = (i, x, y) => (grave(x, y) ? undefined : stays?.(list[i], x ?? '', y ?? '')), same = (i, x, y) => x === y || x?.startsWith('ENDED') || reason(i, x, y);
  const keep = (why, i) => { const k = kept.get(why) ?? { times: 0, first: `${seed}:${i}` }; k.times++; kept.set(why, k); };
  let left = again > 0 ? list.map((_, i) => i).filter((i) => !same(i, a[i], b[i])) : [];
  for (let round = 0; round < again && left.length > 0; round++) {
    fs.writeFileSync(file, JSON.stringify(left.map((i) => list[i])));
    const [c, d] = [await lines(node, file, left.length), await lines(bode, file, left.length)];
    left = left.filter((i, k) => {
      if (grave(c[k], d[k])) { a[i] = c[k]; b[i] = d[k]; }
      if (grave(a[i], b[i]) || !same(i, c[k], d[k])) return true;
      keep('not each time', i);
      a[i] = b[i];
      return false;
    });
  }
  for (let i = 0; i < list.length; i++) {
    done++;
    if (/^("source"|"!!")/.test(a[i] ?? '') && /ReferenceError|SyntaxError/.test(a[i])) broken++;
    if (a[i] === b[i] || a[i]?.startsWith('ENDED')) continue;
    const why = reason(i, a[i], b[i]);
    if (why) { keep(why, i); continue; }
    different++;
    const x = (a[i] ?? '').split(' ; '), y = (b[i] ?? '').split(' ; '), at = x.findIndex((t, k) => t !== y[k]), k = at < 0 ? x.length : at;
    const end = b[i]?.startsWith('ENDED') || (isWrong(b[i]) && !isWrong(a[i])), mild = !end && textOnly(x, y);
    if (end) ended.push(`${seed}:${i}`);
    if (mild) texts++;
    const name = end ? `ends ${mask(b[i]).slice(0, 200)}` : `${mask(x[k] ?? 'nothing')}\n    ${mask(y[k] ?? 'nothing')}`, group = groups.get(name) ?? { mild, end, times: 0, list: [] };
    group.times++;
    if (group.list.length < Math.max(each, 3)) group.list.push(`--- ${seed}:${i}\n${list[i]}\n  Node: ${x.slice(k, k + 3).join(' ; ').slice(0, 400)}\n  bode: ${y.slice(k, k + 3).join(' ; ').slice(0, 900)}`);
    groups.set(name, group);
  }
  fs.rmSync(file);
};
const waiting = Array.from({ length: count }, (_, i) => first + i);
await Promise.all(Array.from({ length: jobs }, async () => { while (waiting.length) await work(waiting.shift()); }));
fs.rmSync(dir, { recursive: true });
const rank = (g) => (g.end ? 0 : g.mild ? 2 : 1);
const sorted = [...groups].sort(([, a], [, b]) => rank(a) - rank(b) || b.times - a.times);
let shown = 0;
for (const [name, g] of sorted) {
  if ((g.mild && !textsToo) || (endsOnly && !g.end)) continue;
  if (shown++ === most) break;
  console.log(`\n=== ${g.times} times: ${name}\n${g.list.slice(0, each).join('\n')}`);
}
for (const [why, k] of [...kept].sort(([, a], [, b]) => b.times - a.times)) console.log(`${k.times} times, as in ${k.first}, on purpose: ${why}`);
console.log(`${done} cases${about}, ${different} differ in ${groups.size} ways: ${ended.length} end the process, ${texts} only in the texts of errors${ended.length ? `; ended by ${ended.slice(0, 20).join(' ')}` : ''}`);
if (broken > done / 10) console.log(`${broken} cases do nothing in Node, as names in them mean nothing: this run says little`);
process.exitCode = (endsOnly ? ended.length : different) > 0 || broken > done / 10 ? 1 : 0;
}
