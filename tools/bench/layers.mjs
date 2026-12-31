// For `apps.mjs --layers`: reads what sample.c saw of a server, and says whose JavaScript was under way and what it was doing.
//
//   own        the machine code of the function itself
//   shared     code that all functions share: calls, looks at objects of any shape, exits; V8's built-ins
//   native     functions of the engine and of the C library
//   collector  the garbage collector, as far as it works on the main thread
//   system     system calls. They are a layer of their own, whoever made them
//
// The names of native functions, and with them the collector, are only known of a binary with symbols: tools/build.sh ./bode-symbols --symbols
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

export const COLUMNS = ['all', 'own', 'shared', 'native', 'collector', 'system'];
const WORDS = 128, SYSTEM_CALLS = 1000;
/** Calls in which a program waits: poll, epoll_wait and others. */
const WAITS = new Set([7, 219, 232, 271, 281, 441]);

const lines = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n'); } catch { return []; } };
/** The last of `list`, sorted by its first member, that begins at or before `a`. */
function before(list, a) {
  let lo = 0, hi = list.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (list[m][0] <= a) lo = m + 1; else hi = m; }
  return list[lo - 1];
}
const sorted = (list) => list.sort((a, b) => a[0] - b[0]);

/** Machine code by address, from what bode (BODE_JIT=map or ops) or V8 said of it. Memory is used again: the last one that was written to a place counts. */
function codeOf(at) {
  const names = new Map(), pieces = [], shared = [];
  for (const l of lines(`${at}.log`)) {
    let m;
    if ((m = /^jit: op (\d+) #(\d+) \d+ \d+ \d+ (\S+)/.exec(l))) pieces.at(-1)?.ops.push([+m[1], m[3], m[2]]);
    else if ((m = /^jit: code (\d+) (\d+) #(\d+) (\d*)/.exec(l))) pieces.push({ from: +m[1], to: +m[1] + +m[2], fun: m[3] === '0' ? null : m[3], main: +m[1] + +m[4], ops: [] });
    else if ((m = /^jit: shared (\d+) (.*)/.exec(l))) { if (m[1] !== '0') shared.push([+m[1], m[2]]); }
    else if ((m = /^jit: (.*?)#(\d+) at \d+ of \d+(?: from (\d+) in (\S+))?/.exec(l))) names.set(m[2], { name: m[1] || `(at ${m[3]})`, file: m[4] ?? '' });
  }
  for (const l of lines(`${at}.code`)) {
    const m = /^([0-9a-f]+) ([0-9a-f]+) (.*)/.exec(l);
    if (!m) continue;
    const from = parseInt(m[1], 16), to = from + parseInt(m[2], 16), j = /^(?:JS|Eval|Script|Function|LazyCompile):?[*~^+]?'?(.*)/.exec(m[3]), q = j && /^(\S*) (.*?):(\d+):\d+$/.exec(j[1]);
    const fun = j ? `v8 ${pieces.length}` : null;
    if (j) names.set(fun, q ? { name: q[1] || `(line ${q[3]})`, file: q[2] } : { name: j[1], file: '' });
    pieces.push({ from, to, fun, main: to, ops: [], what: m[3] });
  }
  const last = new Map();
  for (const p of pieces) for (let a = Math.floor(p.from / 16); a * 16 < p.to; a++) last.set(a, p);
  return { names, shared: sorted(shared), at: (a) => { const p = last.get(Math.floor(a / 16)); return p && a >= p.from && a < p.to ? p : null; } };
}

const plain = (symbol) => symbol.replace(/blood\$(bode_bode\.)?/g, '').replace(/(_[0-9a-f]{16,})?\$[0-9a-f]{20,}/g, '');
const symbols = new Map();
function symbolsOf(bin) {
  if (!symbols.has(bin)) {
    const text = execFileSync('nm', ['-C', '--defined-only', bin], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
    symbols.set(bin, sorted(text.split('\n').map((l) => /^([0-9a-f]+) [tTwWiu] (.*)/.exec(l)).filter(Boolean).map((m) => [parseInt(m[1], 16), plain(m[2])])));
  }
  return symbols.get(bin);
}

/** What is at an address: `js` with the function and, if that is known, the instruction; `shared` or `native` with a name; or null if it is no code. */
function lookup(at, bin) {
  const code = codeOf(at), exe = fs.realpathSync(bin), native = symbolsOf(exe), known = new Map();
  const maps = lines(`${at}.maps`).filter(Boolean).map((l) => { const [range, rights, offset, , , file = ''] = l.split(/\s+/), [from, to] = range.split('-').map((x) => parseInt(x, 16)); return { from, to, runs: rights.includes('x'), offset: parseInt(offset, 16), file }; });
  // (2: a program that is always at the same place)
  const base = fs.readFileSync(exe).readUInt16LE(16) === 2 ? 0 : Math.min(...maps.filter((m) => m.file === exe && m.offset === 0).map((m) => m.from));
  const look = (a) => {
    const p = code.at(a);
    if (p) {
      if (p.fun === null) return { kind: 'shared', name: p.what ?? 'exits' };
      // (a function that was only ever merged into others is not told of by name: its time counts for them)
      const op = a < p.main ? before(p.ops, a) : undefined;
      return { kind: 'js', op: op?.[1] ?? (p.ops.length > 0 ? (a < p.main ? '(entry)' : '(beside the main path)') : undefined), ...(code.names.get(op?.[2]) ?? code.names.get(p.fun) ?? { name: '?', file: '' }) };
    }
    const m = maps.find((x) => x.runs && a >= x.from && a < x.to);
    if (!m) return null;
    if (m.file === exe) return { kind: 'native', name: before(native, a - base)?.[1] ?? '' };
    return m.file === '' || /memfd|deleted/.test(m.file) ? { kind: 'shared', name: before(code.shared, a)?.[1] ?? '' } : { kind: 'native', name: m.file };
  };
  return (a) => { let r = known.get(a); if (r === undefined) known.set(a, r = look(a)); return r; };
}

function layerOf(file) {
  const m = /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file);
  if (m) return m[1];
  if (!file.startsWith('node:')) return file === '' ? '(unknown)' : '(the application)';
  const part = [['http', /http/], ['net, loop', /net|loop|epoll|stream_base|socket/], ['streams', /stream/], ['events', /events/], ['timers, ticks', /timer|task|tick/]].find(([, r]) => r.test(file));
  return `node: ${part?.[0] ?? 'other'}`;
}
const collects = (name) => /\bgc\b|gc_|collect|sweep|Scaveng|MarkCompact|Evacuat|heap::/i.test(name);

/** Microseconds of a request by layer, by function, by instruction and by what the time outside of functions' own code went to: each a Map of names to numbers by COLUMNS. `us` is how long a request took. */
export function layers(at, bin, us) {
  const raw = fs.readFileSync(at), T = new BigUint64Array(raw.buffer, raw.byteOffset, raw.length >> 3), n = Math.floor(T.length / WORDS), what = lookup(at, bin);
  const tables = { layers: new Map(), functions: new Map(), instructions: new Map(), others: new Map() }, sum = {};
  const add = (map, key, column) => { let r = map.get(key); if (!r) map.set(key, r = {}); for (const c of ['all', column]) r[c] = (r[c] ?? 0) + us / n; };
  for (let i = 0; i < n; i++) {
    const o = i * WORDS, call = Number(BigInt.asIntN(64, T[o + 1])), calls = call >= 0 && call < SYSTEM_CALLS;
    if (calls && WAITS.has(call)) continue;
    const here = what(Number(T[o])) ?? { kind: 'native', name: '?' };
    let js = here.kind === 'js' ? here : null, gc = here.kind === 'native' && collects(here.name);
    // the function that called: the next of the return addresses on the stack that is one of JavaScript
    for (let j = 2; j < WORDS && !js; j++) {
      const a = Number(T[o + j]), r = a < 0x10000 ? null : what(a - 1);
      if (r?.kind === 'js') js = r; else if (r?.kind === 'native' && j < 40 && collects(r.name)) gc = true;
    }
    const column = calls ? 'system' : gc ? 'collector' : here.kind === 'js' ? 'own' : here.kind;
    for (const c of ['all', column]) sum[c] = (sum[c] ?? 0) + us / n;
    add(tables.layers, calls ? '(system calls)' : js ? layerOf(js.file) : '(no JavaScript)', column);
    if (calls) continue;
    if (here.kind !== 'js') add(tables.others, `${here.kind} ${here.name}`, column);
    if (!js) continue;
    add(tables.functions, `${js.name} ${js.file.replace(/^.*node_modules\//, '')}`, column);
    if (js.op) add(tables.instructions, js.op, column);
  }
  tables.layers.set('sum', sum);
  return tables;
}
