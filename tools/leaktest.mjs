#!/usr/bin/env node
// Looks for memory that does not come back: does many small things over and over, each in a process of its own, and looks how much the process grows.
//
//   node tools/leaktest.mjs [NAME...] [--bin PATH] [--jobs N] [--most MB] [--time MS]
//
// (There is a turn of the event loop after every 50 rounds: some things may live until then, as what a WeakRef was made for.)
// Each thing is done for --time (400 ms) until the memory has its size, and then for four times as long. More than --most MB (30) that are added then, which
// a second run with three times the time confirms by even more, are a leak. More than 300 MB in all are told as well: dead things that wait too long.
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const five = [1, 2, 3, 4, 5], many = Array.from({ length: 1000 }, (_, i) => i), text = 'abcdefghij'.repeat(100), pairs = many.map((v) => [v, v]);
const record = JSON.stringify({ a: [1, 2, { b: 'text' }], c: null, d: { e: 1.5 } });
class Base { constructor() { this.a = 1; this.b = 'x'; } get c() { return this.a; } }
class More extends Base { #own = 2; constructor(...all) { super(); this.all = all; this.d = this.e = this.f = this.g = 1; } own() { return this.#own; } }
let n = 0;
const kept = [];
let seed = 7;
/** Numbers below `most`, the same ones each time. */
const any = (most) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % most;
const kinds = {
  // lists, short, and long enough to have memory of their own
  literal: () => [1, 2, 3, 4, 5, 6, 7, 8, 9], spread: () => [...[1, 2, 3, 4, 5, 6, 7, 8, 9]], spreadLong: () => [...many], joined: () => [0, ...five, ...five],
  pushed: () => { const a = []; for (let i = 0; i < 9; i++) a.push(i); return a; }, pushedLong: () => { const a = []; for (let i = 0; i < 300; i++) a.push(i); return a; },
  byIndex: () => { const a = []; for (let i = 0; i < 20; i++) a[i] = i; return a; }, unshifted: () => { const a = [...five]; a.unshift(1, 2, 3, 4); return a; },
  spliced: () => { const a = [...five]; a.splice(2, 1, 7, 8, 9, 10, 11); return a; }, grown: () => { const a = [1]; a.length = 50; a[49] = 1; return a; },
  shifted: () => { const a = many.slice(0, 40); while (a.length > 2) a.shift(); return a; }, popped: () => { const a = many.slice(0, 40); while (a.length > 2) a.pop(); return a; },
  slice: () => many.slice(0, 20), sliceLong: () => many.slice(), map: () => five.map((v) => [v]), filter: () => many.filter((v) => v & 1), concat: () => five.concat(five, 1),
  flat: () => [five, [five]].flat(2), flatMap: () => five.flatMap((v) => [v, v]), from: () => Array.from({ length: 12 }, (_, i) => i), of: () => Array.of(1, 2, 3, 4, 5, 6), sorted: () => [5, 4, 3, 2, 1, 9].sort(),
  sortedBy: () => many.slice(0, 50).sort((a, b) => b - a), toSorted: () => five.toSorted(), withNew: () => five.with(1, 2), reversed: () => five.toReversed(), filled: () => new Array(100).fill(0),
  entries: () => [...five.entries()], keys: () => [...five.keys()], sparse: () => { const a = []; a[90000] = 1; a[5] = 2; return a; }, holes: () => [...[1, , 3, , 5, 6, 7]], named: () => { const a = [1, 2]; a.name = 'x'; return a; },
  taken: () => { const [a, b, ...rest] = many.slice(0, 12); return rest; }, swapped: () => { let a = {}, b = []; [a, b] = [b, a]; return a; }, matrix: () => five.map(() => new Array(20).fill(1)),
  // functions and their scopes
  rest: () => ((...all) => all)(1, 2, 3, 4, 5, 6), restLong: () => ((...all) => all.length)(...many), given: () => (function () { return arguments; })(1, 2, 3, 4, 5), closure: () => { const a = {}; return () => a; },
  closures: () => { const all = []; for (let i = 0; i < 6; i++) all.push(() => i); return all; }, bound: () => kinds.closure.bind(null, 1, 2, 3, 4, 5, 6), applied: () => Math.max.apply(null, five), reflected: () => Reflect.construct(More, five),
  caught: () => { try { null.x; } catch (e) { return e; } }, thrown: () => { try { throw new Error('x'); } catch (e) { return e.message; } }, evaluated: () => (0, eval)('[1, 2, 3]'), made: () => new Function('a', 'return a')(1),
  // objects
  object: () => ({ a: 1, b: 2 }), objectLong: () => ({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7 }), added: () => { const o = {}; o.a = o.b = o.c = o.d = o.e = o.f = 1; return o; }, computed: () => { const o = {}; for (let i = 0; i < 20; i++) o['k' + i] = i; return o; },
  counted: () => { const o = {}; for (let i = 0; i < 40; i++) o[i] = i; return o; }, unique: () => ({ ['k' + n++]: 1 }), deleted: () => { const o = { a: 1, b: 2, c: 3, d: 4, e: 5 }; delete o.b; return o; }, copied: () => ({ ...{ a: 1, b: 2, c: 3, d: 4, e: 5 }, f: 1 }),
  left: () => { const { a, ...rest } = { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 }; return rest; }, assigned: () => Object.assign({}, { a: 1, b: 2, c: 3, d: 4, e: 5 }), created: () => Object.create({ a: 1 }), defined: () => Object.defineProperty({}, 'a', { get() { return 1; } }),
  frozen: () => Object.freeze({ a: [1], b: 2 }), class: () => new Base().c, derived: () => new More(1, 2, 3, 4, 5).own(), classes: () => class A { static a = 1; b() {} }, objectEntries: () => Object.entries({ a: 1, b: 2, c: 3, d: 4, e: 5 }),
  fromEntries: () => Object.fromEntries([['a', 1], ['b', 2]]), grouped: () => Object.groupBy(five, (v) => (v & 1 ? 'odd' : 'even')), proxy: () => new Proxy({}, { get: () => 1 }).x, symbol: () => ({ [Symbol('x')]: 1 }), proto: () => ({ __proto__: { a: 1 }, b: 2 }).a,
  json: () => JSON.parse(record), jsonText: () => JSON.stringify({ a: five, b: { c: 'x' } }), cloned: () => structuredClone({ a: five, b: new Map([[1, 2]]) }), weak: () => new WeakRef({}), weakMap: () => new WeakMap([[{}, {}]]),
  finalized: () => { const r = new FinalizationRegistry(() => {}); r.register({}, 1); return r; },
  // Maps and iterators
  Map: () => new Map([[1, 2], [3, 4]]), MapLong: () => new Map(pairs), MapFilled: () => { const m = new Map(); for (let i = 0; i < 30; i++) m.set(i, i); for (let i = 0; i < 30; i++) m.delete(i); return m; }, Set: () => new Set(five), SetLong: () => new Set(many),
  union: () => new Set(five).union(new Set([7, 8, 9])), MapEntries: () => [...new Map([[1, 2], [3, 4], [5, 6]])], generator: () => [...(function* () { yield* five; })()], unfinished: () => (function* () { yield {}; yield 1; })().next(), helpers: () => five.values().map((v) => v + 1).take(3).toArray(),
  // strings and numbers
  joinedText: () => 'text ' + n++, joinedLong: () => text + n++, cut: () => text.slice(n++ % 100, 200), cutShort: () => text.slice(n++ % 100, 105), split: () => 'a,b,c,d,e,f,g'.split(','), splitLong: () => text.split(''), characters: () => [...'some text'], template: () => `${n++} and ${n}`,
  built: () => { let s = ''; for (let i = 0; i < 50; i++) s += i; return s.length; }, flattened: () => (text + n++).charCodeAt(5), upper: () => (text + n++).toUpperCase(), replaced: () => text.replace(/a/g, () => 'xy'), replacedAll: () => text.replaceAll('b', '--'), padded: () => String(n++).padStart(40, 'ab'),
  repeated: () => 'ab'.repeat(200 + n++ % 9), wide: () => '\u20ac'.repeat(100) + n++, matched: () => 'a1b2c3'.match(/[a-z]\d/g), groups: () => /(?<a>\d+)-(\d+)/.exec('12-34').groups.a, matchAll: () => [...'a1b2c3'.matchAll(/([a-z])(\d)/g)], regexp: () => new RegExp('a' + n++ % 50).test('a7'),
  bigints: () => { let s = BigInt(n++); for (let i = 0; i < 2000; i++) s = (s * 3n + 77n) & 0xffffffffffffn; return s; }, bigint: () => (1n << 200n) + BigInt(n++), number: () => (n++ / 3).toFixed(5), date: () => new Date(n++).toISOString(), localized: () => (1234.5 + n++).toLocaleString('en'), collated: () => 'a'.localeCompare('b'),
  // bytes
  typed: () => new Float64Array(20), typedLong: () => new Uint8Array(5000), buffer: () => Buffer.from('some text'), bufferLong: () => Buffer.alloc(20000), subarray: () => Buffer.from(text).subarray(5, 50).toString(), hex: () => Buffer.from(text).toString('hex'), view: () => new DataView(new ArrayBuffer(16)).getInt8(1),
  arrayBuffer: () => new ArrayBuffer(100).slice(5), resized: () => { const b = new ArrayBuffer(10, { maxByteLength: 1000 }); b.resize(900); return b; }, moved: () => new ArrayBuffer(100).transfer(200),
  immutable: () => new Uint8Array(new ArrayBuffer(5000).transferToImmutable()), immutableCopy: () => new ArrayBuffer(200).sliceToImmutable(5), immutableClone: () => structuredClone(new ArrayBuffer(3000).transferToImmutable()), encoded: () => new TextDecoder().decode(new TextEncoder().encode('some text')),
  // what comes later; each gives a promise
  promise: async () => { await null; return [1, 2, 3, 4, 5]; }, promises: () => Promise.all(five.map((v) => Promise.resolve(v))), rejected: () => Promise.reject(new Error('x')).catch((e) => e), chained: () => Promise.resolve(1).then((v) => [v]).then((v) => v).finally(() => {}),
  asyncGenerator: async () => { const all = []; for await (const v of (async function* () { yield 1; yield {}; })()) all.push(v); return all; }, asyncCaught: async () => { try { await Promise.reject(1); } catch { return []; } }, race: () => Promise.race([Promise.resolve(1), new Promise(() => {})]),
  ticks: () => new Promise((done) => process.nextTick(done, [])), immediate: () => new Promise((done) => setImmediate(done)), micro: () => new Promise((done) => queueMicrotask(done)), timer: () => { clearTimeout(setTimeout(() => {}, 1000)); }, interval: () => { clearInterval(setInterval(() => {}, 1000)); },
  // of the library
  events: async () => { const e = new (await import('node:events')).EventEmitter(); e.on('x', () => {}).once('x', () => {}); e.emit('x', 1, 2, 3, 4); return e; }, target: () => { const t = new EventTarget(); t.addEventListener('x', () => {}); return t.dispatchEvent(new Event('x')); }, aborted: () => { const c = new AbortController(); c.signal.addEventListener('abort', () => {}); c.abort(); return c.signal; },
  url: () => new URL('https://example.com/a?b=' + n++).searchParams.get('b'), stream: async () => { const { Readable } = await import('node:stream'); const all = []; for await (const v of Readable.from([1, 2])) all.push(v); return all; }, webStream: async () => { const all = []; for await (const v of ReadableStream.from([1, 2])) all.push(v); return all; },
  hash: () => process.getBuiltinModule('crypto').createHash('sha256').update('x' + n++).digest('hex'), random: () => process.getBuiltinModule('crypto').randomBytes(16), inspected: () => process.getBuiltinModule('util').inspect({ a: five, b: new Map([[1, 2]]) }), formatted: () => process.getBuiltinModule('util').format('%s %d %j', 'a', 1, {}),
  path: () => process.getBuiltinModule('path').join('/a', String(n++), '../b'), read: () => process.getBuiltinModule('fs').readFileSync(import.meta.filename, 'utf8').length, stat: () => process.getBuiltinModule('fs').statSync(import.meta.filename), listed: () => process.getBuiltinModule('fs').readdirSync(import.meta.dirname), readLater: () => process.getBuiltinModule('fs').promises.readFile(import.meta.filename),
  zipped: () => { const z = process.getBuiltinModule('zlib'); return z.gunzipSync(z.gzipSync(text)); }, 
  // the same text again, some kept and used, and texts that never come again
  sameText: () => { const some = kept[any(50)] = new Function('a', `let b = ${any(20)}; return () => a + b;`); return some(1)(); }, otherTexts: () => new Function('a', `return a + ${n++}; // ${text}`)(1),
  // functions of all sizes that are used for a while, as compiled templates are: new ones have to find the places of the old
  functionsKept: () => { const some = kept[any(1000)] = new Function('a', `a += ${n++};${'a = a * 3 + 1;'.repeat(any(4) ? any(5) : 100 + any(300))}return a;`); return some(1); },
  weakLists: () => new WeakRef(Array.from({ length: 300 }, (_, i) => i)),
  script: () => process.getBuiltinModule('vm').runInNewContext('a + 1', { a: 1 }), compiled: () => new (process.getBuiltinModule('vm').Script)('var a' + n++ % 9), stored: () => new (process.getBuiltinModule('async_hooks').AsyncLocalStorage)().run({}, () => 1),
};

const args = process.argv.slice(2), file = fileURLToPath(import.meta.url);
if (args[0] === '--one') {
  const make = kinds[args[1]], time = Number(args[2]);
  globalThis.last = undefined;
  // (its own loop for each, as machine code is made for what it does)
  const some = async (until) => {
    let rounds = 0;
    while (performance.now() < until) { for (let i = 0; i < 50; i++) { const r = globalThis.last = make(); if (r instanceof Promise) await r; } rounds += 50; await new Promise(setImmediate); }
    return rounds;
  };
  const rss = () => process.memoryUsage().rss / 1048576;
  await some(performance.now() + time);
  const before = rss(), rounds = await some(performance.now() + time * 4);
  console.log(JSON.stringify({ more: rss() - before, rounds, cpu: process.cpuUsage().user * 1000 / rounds, peak: process.resourceUsage().maxRSS / 1024 }));
} else {
  const option = (name, other) => { const i = args.indexOf(name); return i < 0 ? other : args.splice(i, 2)[1]; };
  const bin = path.resolve(option('--bin', './bode')), jobs = Number(option('--jobs', Math.min(2, os.cpus().length))), most = Number(option('--most', 30)), time = Number(option('--time', 400));
  for (const a of args) if (!(a in kinds)) { console.error(`no such thing: ${a}`); process.exit(2); }
  const names = args.length ? args : Object.keys(kinds);
  const one = (name, ms) => new Promise((done) => {
    const child = spawn('/bin/sh', ['-c', 'ulimit -d 3000000 && exec "$@"', 'sh', bin, '--js-immutable-arraybuffer', file, '--one', name, String(ms)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err = (err + d).slice(-300); });
    child.on('close', (code, signal) => { try { done(JSON.parse(out)); } catch { done({ failed: `${signal ?? `exit ${code}`} ${err}` }); } });
  });
  let next = 0, bad = 0;
  await Promise.all(Array.from({ length: jobs }, async () => {
    while (next < names.length) {
      const name = names[next++];
      let r = await one(name, time);
      if (r.more > most) { const longer = await one(name, time * 3); if (!longer.failed && longer.more < r.more * 1.5) longer.more = 0; r = longer; }
      if (r.failed) { bad++; console.log(`${name}: ${r.failed}`); } else if (r.more > most) { bad++; console.log(`${name}: a leak, ${Math.round(r.more)} MB more in ${r.rounds} rounds, ${Math.round(r.more * 1048576 / r.rounds)} bytes in each`); }
      else if (r.peak > 300) { bad++; console.log(`${name}: ${Math.round(r.peak)} MB at most`); }
    }
  }));
  console.log(`${names.length} things done over and over, ${bad} with too much memory`);
  process.exit(bad ? 1 : 0);
}
