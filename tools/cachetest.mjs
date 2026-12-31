#!/usr/bin/env node
// Tests the byte code in the compile cache (src/code_cache.blood, lib/internal/compile_cache.js).
//
//   node tools/cachetest.mjs [BINARY] [--seed N] [--count N]
//
// - Programs say the same without a cache, with an empty one, and with what an earlier run left, also if they call other functions than that run.
// - Entries that were damaged, cut off, exchanged or made by another build are not used, and nobody notices: no crash, no other output. N times at random.
// - An entry that others can write is not used.
// - Processes and worker threads may write the same entries at the same time.
import assert from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const { values: o, positionals } = parseArgs({ allowPositionals: true, options: { seed: { type: 'string', default: String(Date.now() % 1e9) }, count: { type: 'string', default: '150' } } });
const bin = path.resolve(positionals[0] ?? 'bode');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-cachetest-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const file = (name, text) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };

// ---- what a program can be made of
file('language.js', `
'use strict';
const seen = [];
class Base { #secret = 7n; static made = 0; static { Base.made += 1; } get secret() { return this.#secret; } #hidden() { return 'hidden'; } reveal() { return this.#hidden() + String(this.#secret); } static #own(x) { return x * 2; } static twice(x) { return Base.#own(x); } has(o) { return #secret in o; } }
class Derived extends Base { field = 'f'; ['com' + 'puted'] = 1; constructor(...rest) { super(); this.rest = rest; this.target = new.target.name; } reveal() { return super.reveal() + '!'; } static *[Symbol.iterator]() { yield* [1, 2, 3]; } }
function* numbers(n) { try { for (let i = 0; i < n; i++) { const got = yield i; if (got) seen.push(got); } } finally { seen.push('closed'); } }
async function* later() { yield 1; await null; yield 2; }
const tag = (parts, ...values) => parts.raw.join('|') + values.join();
function shapes({ a, b: { c = 5, ...others } = {}, ...rest } = {}, [first, , third = 'x', ...tail] = []) { return [a, c, others, rest, first, third, tail]; }
function labels(n) { outer: for (let i = 0; i < n; i++) { for (const k in { p: 1, q: 2 }) { if (i === 2) continue outer; if (i === 4) break outer; seen.push(k + i); } } switch (n) { case 5: seen.push('five'); default: seen.push('other'); } }
function throws(what) { try { if (what) throw new TypeError('no: ' + what); return 'fine'; } catch ({ message }) { return message; } finally { seen.push('finally'); } }
function never(a, b) { class Inner { x = a; static y = () => b; } return function named() { return named.name + new Inner().x + Inner.y(); }; }
const wide = 'żółć 漢字 \\u{1F600}', \u00e4\u00f6 = 'umlaut', regex = /(?<year>\\d{4})-\\u{61}/giu;
exports.run = async function run(more) {
  const d = new Derived(1, 'two');
  seen.push(d.reveal(), d.secret, d.rest, d.target, d.computed, d.has({}), d.has(d), Base.twice(21), [...Derived], Base.made);
  const it = numbers(3); it.next(); it.next('sent'); it.return();
  for await (const x of later()) seen.push(x);
  seen.push(tag\`a\${1}\\n\${2}b\`, \`t\${wide.length}\`, wide, \u00e4\u00f6, 'on 2024-a'.replace(regex, '[$<year>]'), 123456789012345678901234567890n * 3n, 1.5e300, -0, 0xff, .1 + .2);
  seen.push(shapes({ a: 1, b: { c: 2, d: 3 }, e: 4 }, [1, 2, 3, 4, 5]), shapes(), throws(), throws('reason'));
  labels(5);
  let undef; undef ??= 'set'; undef &&= undef + '?'; seen.push(undef, typeof nothing, undef?.length, (() => { try { early; } catch (e) { return e.message; } let early; })());
  if (more) seen.push(never('A', 'B')(), never.toString(), [3, 1, 2].sort((a, b) => a - b));
  const stack = (() => { try { null.x; } catch (e) { return e.stack.split('\\n').slice(0, 3).join('\\n'); } })();
  return [seen, stack];
};
`);
file('sloppy.js', `
function mapped(a, b) { arguments[0] = 'changed'; b = 2; return [a, arguments[1], arguments.length]; }
function dynamic(code) { var here = 1; eval(code); return [here, typeof added]; }
function around(o) { with (o) { return inside + (typeof outside); } }
function old() { if (true) { function hoisted() { return 'hoisted'; } } return hoisted(); }
var self = this, octal = 010;
module.exports = (more) => [mapped(1, 0), dynamic('var added = 1; here = 5'), around({ inside: 'in' }), old(), self === module.exports, octal, (function() { return this === globalThis; })(), more ? mapped.toString() + around.length : 0];
return;
`);
file('module.mjs', `
import fs, { existsSync as exists } from 'node:fs';
import * as other from './other.mjs';
import sloppy from './sloppy.js';
export { value as renamed } from './other.mjs';
export * from './other.mjs';
export let counter = 0;
export default class { static name2 = 'default'; }
const waited = await Promise.resolve('waited');
export function count() { counter++; other.change(); return [counter, other.value]; }
export function rarely() { return () => [exists === fs.existsSync, Object.keys(other), import.meta.url.slice(-10), typeof sloppy]; }
export { waited };
`);
file('other.mjs', `export let value = 1; export function change() { value++; helper(); } function helper() { value *= 2; } export const dynamic = async () => (await import('./language.js')).default.run.name;`);
const main = file('main.js', `
#!/not/read
const more = process.argv.includes('more'), util = require('node:util');
const show = (x) => console.log(util.inspect(x, { depth: 9, breakLength: 200 }));
require('./language.js').run(more).then(async (r) => {
  show(r);
  show(require('./sloppy.js')(more));
  const m = await import('./module.mjs');
  show([m, m.count(), m.counter, m.renamed, m.default.name2, m.waited, await m.dynamic(), more ? m.rarely()() : 0]);
  if (process.argv.includes('threads')) { const { Worker, isMainThread } = require('node:worker_threads'); if (isMainThread) for (let i = 0; i < 4; i++) new Worker(__filename, { argv: ['more'], stdout: true }).on('exit', (c) => { process.exitCode ||= c; }); }
  if (process.argv.includes('inspect')) { // compiles all functions that wait
    const { Session } = require('node:inspector'), s = new Session(), found = new Set();
    s.connect();
    s.on('Debugger.scriptParsed', ({ params: p }) => { if (p.url.endsWith('language.js')) found.add([p.url.slice(-11), p.endLine, p.length].join(' ')); });
    s.post('Debugger.enable');
    show([found, await require('./language.js').run(true)]);
    s.disconnect();
  }
  if (process.argv.includes('fail')) null.x;
});
`.trimStart());

const options = (env) => ({ encoding: 'utf8', timeout: 60000, env: { PATH: process.env.PATH, ...env } });
const run = (args, env) => { const { status, signal, stdout, stderr } = spawnSync(bin, [main, ...args], options(env)); return { status, signal, stdout, stderr: stderr.replace(/^\[compile cache\].*\n/gm, ''), told: stderr }; };
const same = (have, want, what) => { for (const k of ['status', 'signal', 'stdout', 'stderr']) assert.strictEqual(have[k], want[k], what); };
const cache = path.join(dir, 'cache');
const entries = () => fs.readdirSync(cache, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).sort();
const VERBOSE = { NODE_DEBUG_NATIVE: 'COMPILE_CACHE' };
const taken = (r) => new Set(r.told.match(/for .* was accepted/g)).size;

// ---- the same with and without
const plain = run([]), more = run(['more']), failed = run(['fail']), inspected = run(['inspect']);
assert.strictEqual(plain.status, 0, plain.stderr);
assert.strictEqual(more.status, 0, more.stderr);
assert.strictEqual(failed.status, 1);
assert.strictEqual(inspected.status, 0, inspected.stderr);
same(run([], { NODE_COMPILE_CACHE: cache }), plain, 'an empty cache');
const files = entries();
assert.ok(files.length >= 5);
for (const f of files) assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
const again = run([], { NODE_COMPILE_CACHE: cache, ...VERBOSE });
same(again, plain, 'a full cache');
assert.strictEqual(taken(again), files.length, again.told);
assert.doesNotMatch(again.told, /writing cache/);
same(run(['more'], { NODE_COMPILE_CACHE: cache }), more, 'other functions than the last time');
same(run(['more'], { NODE_COMPILE_CACHE: cache }), more, 'other functions once more');
same(run(['fail'], { NODE_COMPILE_CACHE: cache }), failed, 'an error');
same(run(['inspect'], { NODE_COMPILE_CACHE: cache }), inspected, 'an inspector that comes later');
const frozen = file('frozen.js', `
const v8 = require('node:v8'), { createRequire } = require('node:module'), get = createRequire(process.cwd() + '/');
const language = get('./language.js'), sloppy = get('./sloppy.js');
v8.startupSnapshot.setDeserializeMainFunction(() => { language.run(true).then((r) => console.log(JSON.stringify([r[0], sloppy(true)], (k, v) => typeof v === 'bigint' ? String(v) : v))); });
`);
const thawed = (env) => {
  const blob = path.join(dir, 'blob'), o = { ...options(env), cwd: dir };
  const made = spawnSync(bin, ['--snapshot-blob', blob, '--build-snapshot', frozen], o);
  assert.strictEqual(made.status, 0, made.stderr);
  const r = spawnSync(bin, ['--snapshot-blob', blob], o);
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout;
};
const cold = thawed({});
assert.ok(cold.length > 100);
for (let i = 0; i < 2; i++) assert.strictEqual(thawed({ NODE_COMPILE_CACHE: cache }), cold, 'a snapshot of code from the cache');
for (const mode of ['always', 'never', 'keep']) same(run(['more'], { NODE_COMPILE_CACHE: cache, BODE_DEFER: mode }), more, `BODE_DEFER=${mode}`);
for (const mode of ['always', 'dead,300']) same(run(['more'], { NODE_COMPILE_CACHE: cache, BODE_GC: mode }), more, `BODE_GC=${mode}`);
same(run(['more'], { NODE_COMPILE_CACHE: cache, BODE_JIT: 'always' }), more, 'BODE_JIT=always');

// ---- damage. What was good comes back afterwards
const good = new Map(entries().map((f) => [f, fs.readFileSync(f)]));
const restore = () => { for (const [f, bytes] of good) fs.writeFileSync(f, bytes); };
const READONLY = { NODE_COMPILE_CACHE: cache, NODE_COMPILE_CACHE_READONLY: '1' };
let seed = Number(o.seed);
const random = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor(seed / 2 ** 32 * n); };
const names = [...good.keys()];
const HOW = {
  'a bit': (b) => { const c = Buffer.from(b), at = random(c.length); c[at] ^= 1 << random(8); return c; },
  'some bytes': (b) => { const c = Buffer.from(b), at = random(c.length); for (let i = at; i < Math.min(c.length, at + 1 + random(40)); i++) c[i] = random(256); return c; },
  'its end missing': (b) => b.subarray(0, random(b.length)),
  'more at its end': (b) => Buffer.concat([b, Buffer.alloc(1 + random(20), random(256))]),
  'zeros': (b) => { const c = Buffer.from(b), at = random(c.length); c.fill(0, at, Math.min(c.length, at + random(5000))); return c; },
  'bytes missing within': (b) => { const at = random(b.length); return Buffer.concat([b.subarray(0, at), b.subarray(at + 1 + random(9))]); },
  'that of another file': () => good.get(names[random(names.length)]),
};
for (let i = 0; i < Number(o.count); i++) {
  const from = seed, f = names[random(names.length)], how = Object.keys(HOW)[i % Object.keys(HOW).length];
  fs.writeFileSync(f, HOW[how](good.get(f)));
  same(run(['more'], READONLY), more, `${path.basename(f)} with ${how}: --seed ${from}`);
  fs.writeFileSync(f, good.get(f));
}
// all of them at once, and then they are made anew
for (const f of names) fs.writeFileSync(f, HOW['a bit'](good.get(f)));
same(run(['more'], { NODE_COMPILE_CACHE: cache }), more, 'all entries damaged');
assert.strictEqual(taken(run(['more'], { ...READONLY, ...VERBOSE })), names.length);

// ---- whose it is
restore();
for (const f of names) fs.chmodSync(f, 0o666);
const open = run(['more'], { ...READONLY, ...VERBOSE });
same(open, more, 'entries that others can write');
assert.strictEqual(taken(open), 0);
for (const f of names) fs.chmodSync(f, 0o600);

// ---- another build, which differs in one letter of a constant: of the same length, with the same code. (Without the three sections of tools/gen_image.mjs, which makes them anew.)
restore();
const exe = fs.readFileSync(bin), letter = exe.indexOf('Unexpected end of input');
assert.ok(letter > 0);
exe.writeUInt16LE(exe.readUInt16LE(60) - 3, 60);
const other = path.join(dir, 'other');
for (const change of ['U', 'u']) {
  exe.write(change, letter);
  fs.rmSync(other, { force: true }); // a new file: the system may still hold the one that ran a moment ago (ETXTBSY)
  fs.writeFileSync(other, exe, { mode: 0o755 });
  const made = spawnSync(other, [path.join(import.meta.dirname, 'gen_image.mjs'), other], { encoding: 'utf8' });
  assert.strictEqual(made.status, 0, made.stderr);
  const env = { env: { PATH: process.env.PATH, NODE_COMPILE_CACHE: cache, ...VERBOSE }, encoding: 'utf8' };
  for (const [i, all] of [[0, false], [1, true]]) {
    const r = spawnSync(other, [main, 'more'], env), n = new Set(r.stderr.match(/for .* was accepted/g)).size;
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout, more.stdout);
    assert.strictEqual(n, all ? names.length : 0, `${n} entries of ${i ? 'its own' : 'another build'} were taken`);
  }
}
fs.rmSync(other);
restore();

// ---- the text changed, or how it is compiled
const sloppy = path.join(dir, 'sloppy.js'), text = fs.readFileSync(sloppy, 'utf8');
fs.writeFileSync(sloppy, text.replace("'hoisted'", "'changed'"));
same(run([], { NODE_COMPILE_CACHE: cache }), { ...plain, stdout: plain.stdout.replace("'hoisted'", "'changed'") }, 'a changed file');
fs.writeFileSync(sloppy, text);
restore();

// ---- many at a time
fs.rmSync(cache, { recursive: true });
const started = Array.from({ length: 6 }, (_, i) => new Promise((resolve) => {
  let out = '';
  spawn(bin, [main, ...(i % 2 ? ['more', 'threads'] : ['threads'])], { env: { PATH: process.env.PATH, NODE_COMPILE_CACHE: cache }, stdio: ['ignore', 'pipe', 'inherit'] }).on('close', (code) => resolve([code, out])).stdout.on('data', (d) => { out += d; });
}));
for (const [i, [code, out]] of (await Promise.all(started)).entries()) { assert.strictEqual(code, 0); assert.strictEqual(out, (i % 2 ? more : plain).stdout); }
assert.strictEqual(entries().length, names.length);
same(run(['more'], { NODE_COMPILE_CACHE: cache }), more, 'after many at a time');
console.log(`compile cache: ${o.count} damaged entries, all as they should be`);
