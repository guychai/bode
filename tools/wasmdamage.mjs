// The modules of WebAssembly's test suite with a few bytes of them changed, and with hostile imports, against Node: bode has to take and to refuse the same
// modules, and those that are still sound have to give the same results, also while imports and `valueOf` let memories and tables grow, assign to
// them, call back or throw. `wasmfuzz.mjs` makes sound modules of its own; this is about the checks that keep broken ones from running.
//
//   node tools/wasmdamage.mjs [--bin PATH] [--node PATH] [--seed N] [--count N] [--modules N] [--jobs N] [--only SEED/INDEX]
//
// --count rounds of --modules each. Machine code of all modes: BODE_JIT=off, always, and always,count. --only shows one module of a round.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

const root = path.join(import.meta.dirname, '..');
const MODES = ['off', 'always', 'always,count'];

// ---- modules

async function suite() {
  const { parse, assemble } = await import('./wasm_text.mjs');
  const folder = path.join(root, 'third_party/wasm-testsuite'), list = [];
  for (const name of fs.readdirSync(folder, { recursive: true }).sort()) {
    if (!name.endsWith('.wast') || name.startsWith('.')) continue;
    let script;
    try { script = parse(fs.readFileSync(path.join(folder, name), 'latin1')); } catch { continue; }
    for (const x of script) {
      if (x[0] !== 'module') continue;
      const from = typeof x[1] === 'string' && x[1][0] === '$' ? 2 : 1;
      if (typeof x[from] === 'string') continue;
      try {
        const bytes = Buffer.from(assemble(['module', ...x.slice(from)]).bytes);
        if (bytes.length < 4000 && WebAssembly.validate(bytes)) list.push([path.basename(name), bytes]);
      } catch { /* what the assembler does not know */ }
    }
  }
  return list;
}

function random(seed) {
  let s = Math.imul(seed, 0x9E3779B1) ^ 0x5bd1e995;
  const next = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, s | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const int = (n) => Math.floor(next() * n);
  return { int, of: (list) => list[int(list.length)], chance: (p) => next() < p };
}

const leb = (n) => { const out = []; do { out.push(n & 127 | (n > 127 ? 128 : 0)); n >>>= 7; } while (n); return out; };

/** The sections of a module as `{ id, body }`, that of the code as `{ id, functions }`. */
function split(bytes) {
  let at = 8;
  const number = () => { let n = 0, by = 1; for (;;) { const x = bytes[at++]; n += (x & 127) * by; by *= 128; if (x < 128) return n; } };
  const take = () => { const n = number(); at += n; return [...bytes.subarray(at - n, at)]; };
  const out = [];
  while (at < bytes.length) {
    const id = bytes[at++];
    if (id === 10) { number(); out.push({ id, functions: Array.from({ length: number() }, take) }); } else out.push({ id, body: take() });
  }
  return out;
}

const join = (sections) => Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...sections.flatMap(({ id, body, functions }) => {
  const all = body ?? [...leb(functions.length), ...functions.flatMap((f) => [...leb(f.length), ...f])];
  return [id, ...leb(all.length), ...all];
})]);

// instructions, prefixes and types, and numbers at the edges of what fits
const ODD = [0, 1, 2, 3, 4, 5, 8, 10, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x1a, 0x1b, 0x1f, 0x20, 0x21, 0x22, 0x28, 0x36, 0x3f, 0x40, 0x41, 0x63, 0x64, 0x6b, 0x6e, 0x6f, 0x70, 0x7b,
  0x7c, 0x7d, 0x7e, 0x7f, 0x80, 0xd0, 0xd1, 0xd3, 0xfb, 0xfc, 0xfd, 0xfe, 0xff];
const EDGES = [[0x7f], [0x80, 0x7f], [0xf0, 0xff, 3], [0xff, 0xff, 3], [0x80, 0x80, 4], [0xff, 0xff, 0xff, 0xff, 7], [0x80, 0x80, 0x80, 0x80, 8], [0xff, 0xff, 0xff, 0xff, 15], [0xfc, 0xff, 0xff, 0xff, 15],
  [255, 255, 255, 255, 255, 255, 255, 255, 255, 1]];

function damage(r, list) {
  const [name, bytes] = r.of(list), sections = split(bytes), functions = sections.find((s) => s.functions)?.functions;
  for (let i = r.chance(0.17) ? 2 : 1; i > 0; i--) {
    const to = functions?.length && r.chance(0.8) ? r.of(functions) : r.of(sections)?.body;
    if (!to?.length) continue;
    const at = r.int(to.length);
    switch (r.int(9)) {
      case 0: to[at] = r.int(256); break;
      case 1: case 2: to[at] = r.of(ODD); break;
      case 3: to[at] ^= 1 << r.int(7); break;
      case 4: to[at] = to[at] + r.of([1, -1, 2]) & 255; break;
      case 5: to.splice(at, 1); break;
      case 6: to.splice(at, 0, r.of(ODD)); break;
      case 7: { const from = r.of(functions?.length ? functions : [to]), p = r.int(from.length), n = 1 + r.int(6); to.splice(at, r.chance(0.5) ? n : 0, ...from.slice(p, p + n)); break; }
      default: to.splice(at, 1, ...r.of(EDGES));
    }
  }
  return [name, join(sections).toString('base64')];
}

// ---- in the program that is tested

const said = (e) => `${e?.name}: ${e?.message}`.replace(/Import #\d+ "[^"]*" "[^"]*": /, '');
const show = (v) => typeof v === 'bigint' ? `${v}n` : typeof v === 'function' ? 'function' : Array.isArray(v) ? `[${v.map(show)}]` : typeof v === 'object' && v ? 'object' : Object.is(v, -0) ? '-0' : String(v);
const sum = (bytes) => { let h = 0; for (let i = 0; i < bytes.length && i < 200000; i++) if (bytes[i]) h = Math.imul(h ^ bytes[i] ^ i, 0x01000193); return h; };
const ARGUMENTS = [[0, 0, 0, 0, 0, 0], [1, 2, 3, 4, 5, 6], [-1, 65532, 7, -8, 0, 1], [2147483647, 1, 65535, 3, 0, 0], [0n, 1n, 2n, 3n], [-1n, 65535n, 1n, 2n], [1n, 4294967296n, 8n, 1n], [0, 1n, 1, 1n], [1n, 1, 1n, 1]];

/** What a module does: lines. */
function run(bytes, out) {
  const { Module, Instance, Memory, Table, Global, Tag, RuntimeError } = WebAssembly;
  let module, exported = {}, calls = 0, deep = 0;
  try { module = new Module(bytes); } catch (e) { out.push(`refused ${said(e)}`); return; }
  out.push('sound');
  const imports = {};
  const all = (type) => [...Object.values(exported), ...Object.values(imports).flatMap((o) => Object.values(o))].filter((v) => v instanceof type);
  const act = () => {
    const functions = Object.values(exported).filter((v) => typeof v === 'function');
    try {
      switch (calls % 8) {
        case 0: for (const m of all(Memory)) m.grow(1); break;
        case 1: for (const t of all(Table)) t.grow(3); break;
        case 2: for (const t of all(Table)) t.set(0, null); break;
        case 3: for (const g of all(Global)) g.value = 1; break;
        case 4: if (deep < 3 && functions.length) { deep++; try { functions[calls % functions.length](1, 2, 3); } finally { deep--; } } break;
        case 5: for (const m of all(Memory)) structuredClone(new Uint8Array(m.buffer, 0, 1)); break;
        case 6: for (const t of all(Table)) if (functions.length) t.set(1, functions[0]); break;
        default:
      }
    } catch (e) { out.push(`act ${said(e)}`); }
  };
  const answer = () => {
    act();
    switch (calls % 5) {
      case 0: return undefined;
      case 1: return calls;
      case 2: return { valueOf() { act(); return calls; } };
      case 3: if (calls % 4 === 0) throw new RangeError('host'); return BigInt(calls);
      default: return [1, 2, 3];
    }
  };
  for (const { module: from, name, kind } of Module.imports(module)) {
    (imports[from] ??= {})[name] = kind === 'function' ? (...v) => { if (++calls > 300) throw new Error('enough'); out.push(`called with ${v.map(show)}`); return answer(); }
      : kind === 'memory' ? new Memory({ initial: 1, maximum: 2 }) : kind === 'table' ? new Table({ initial: 10, maximum: 20, element: 'anyfunc' }) : kind === 'tag' ? new Tag({ parameters: [] }) : 7;
  }
  try { exported = new Instance(module, imports).exports; } catch (e) { out.push(said(e)); return; }
  for (const objects of [false, true]) for (const [name, x] of Object.entries(exported)) {
    if (typeof x === 'function') for (const plain of ARGUMENTS) {
      const args = objects ? plain.map((n) => ({ valueOf() { calls++; act(); return n; } })) : plain;
      try { out.push(`${name} ${show(x(...args))}`); } catch (e) { out.push(`${name} ${said(e)}`); if (/call stack/.test(e?.message)) return; }
    } else if (x instanceof Memory) out.push(`${name} ${x.buffer.byteLength} ${sum(new Uint8Array(x.buffer))}`);
    else if (x instanceof Table) out.push(`${name} ${x.length}`);
    else if (x instanceof Global) { try { out.push(`${name} ${show(x.value)}`); } catch (e) { out.push(`${name} ${said(e)}`); } }
  }
}

/** Runs the modules of a file and writes what they do, a line for each. Those that do not end are "late"; Node says which, and the others leave them out. */
function child(file, lateFile, only) {
  const list = JSON.parse(fs.readFileSync(file)), late = lateFile === '-' ? null : new Set(JSON.parse(fs.readFileSync(lateFile)));
  for (let i = 0; i < list.length; i++) {
    if (only !== undefined && i !== Number(only)) continue;
    let out = [];
    const bytes = Buffer.from(list[i][1], 'base64');
    if (late?.has(i)) out = ['late'];
    else if (late) run(bytes, out);
    else { globalThis.go = () => run(bytes, out); try { vm.runInThisContext('go()', { timeout: 400 }); } catch { out = ['late']; } }
    fs.writeSync(1, `${JSON.stringify([i, out])}\n`);
  }
}

// ---- the comparison

// Where V8 does not follow the standard or has limits of its own, or where only the words of an error differ.
const BESIDE = /element segment out of|Out of memory: Cannot|implementation limit|s128 WebAssembly|^LinkError|call stack|unaligned accesses|found unreachable of type \(ref|ref\.eq\[|br_on_non_null must target/;
/** Whether a memory of gigabytes grew in one of them only, which is up to the machine. */
const noRoom = (x, y) => /^.* -1n?$/.test(y) && /^.* \d{4,}n?$/.test(x);

const start = (bin, args, env) => new Promise((done) => {
  const p = spawn(bin, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 }), out = [], err = [];
  p.stdout.on('data', (b) => out.push(b));
  p.stderr.on('data', (b) => err.push(b));
  p.on('close', (code, signal) => {
    const lines = [];
    for (const l of Buffer.concat(out).toString().split('\n')) if (l.endsWith(']')) { const [i, x] = JSON.parse(l); lines[i] = x; }
    done({ ended: code === 0 ? null : signal ?? code, lines, err: Buffer.concat(err).toString().slice(0, 300) });
  });
});

async function round(o, seed, list, folder) {
  const r = random(seed), modules = Array.from({ length: o.modules }, () => damage(r, list)), file = path.join(folder, `${seed}.json`), late = path.join(folder, `${seed}.late`), found = [];
  fs.writeFileSync(file, JSON.stringify(modules));
  const args = [import.meta.filename, '--run', file], only = o.only ? [o.only.split('/')[1]] : [];
  const node = await start(o.node, ['--liftoff-only', '--no-warnings', ...args, '-', ...only]);
  if (node.ended !== null) found.push(`${seed}: Node ended with ${node.ended} at ${node.lines.length}: ${node.err}`);
  for (let i = 0; i < modules.length; i++) node.lines[i] ??= ['late'];
  fs.writeFileSync(late, JSON.stringify(node.lines.flatMap((x, i) => x[0] === 'late' ? [i] : [])));
  for (const mode of MODES) {
    const { ended, lines, err } = await start(o.bin, [...args, late, ...only], { BODE_JIT: mode });
    if (ended !== null) found.push(`${seed}/${lines.length} ${mode} (${modules[lines.length]?.[0]}): bode ENDED with ${ended} ${err}`);
    for (let i = 0; i < lines.length; i++) {
      const x = node.lines[i], y = lines[i];
      if (o.only && y) console.log(`${mode}\n  ${y.join('\n  ').slice(0, 5000)}`);
      if (!y || x[0] === 'late' || x[0].startsWith('refused') && y[0].startsWith('refused')) continue;
      const k = x.findIndex((l, j) => l !== y[j]), at = k < 0 ? x.length : k;
      if (k < 0 && x.length === y.length || BESIDE.test(x[at] ?? '') || BESIDE.test(y[at] ?? '') || noRoom(x[at] ?? '', y[at] ?? '')) continue;
      found.push(`${seed}/${i} ${mode} (${modules[i][0]}) line ${at}\n    Node ${(x[at] ?? 'nothing').slice(0, 200)}\n    bode ${(y[at] ?? 'nothing').slice(0, 200)}`);
    }
  }
  if (o.only) console.log(`Node\n  ${node.lines[only[0]].join('\n  ').slice(0, 5000)}\n${modules[only[0]].join(' ')}`);
  return [node.lines.filter((x) => x[0] === 'sound').length, found];
}

if (process.argv[2] === '--run') child(...process.argv.slice(3));
else {
  const o = { bin: path.join(root, 'bode'), node: process.execPath, seed: Date.now() % 1e6, count: 10, modules: 1000, jobs: 2, only: null }, a = process.argv.slice(2);
  for (let i = 0; i < a.length; i += 2) {
    const name = a[i].slice(2);
    if (!a[i].startsWith('--') || !(name in o)) { console.error(`wasmdamage: unknown ${a[i]}`); process.exit(2); }
    o[name] = typeof o[name] === 'number' ? Number(a[i + 1]) : a[i + 1];
  }
  if (o.only) { o.seed = Number(o.only.split('/')[0]); o.count = 1; }
  const list = await suite();
  if (!list.length) { console.error('wasmdamage: no modules; see `node tools/wasmtest.mjs` for third_party/wasm-testsuite'); process.exit(2); }
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmdamage-'));
  let next = o.seed, sound = 0, bad = 0;
  try {
    await Promise.all(Array.from({ length: o.jobs }, async () => {
      while (next < o.seed + o.count) {
        const [n, found] = await round(o, next++, list, folder);
        sound += n;
        bad += found.length;
        for (const f of found.slice(0, 10)) console.log(f);
      }
    }));
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
  console.log(`${o.count * o.modules} modules from seed ${o.seed}, ${sound} of them sound, ${bad} findings`);
  process.exit(bad ? 1 : 0);
}
