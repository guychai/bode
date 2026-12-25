#!/usr/bin/env node
// Runs WebAssembly's core test suite (https://github.com/WebAssembly/testsuite) with bode.
//
//   node tools/wasmtest.mjs [names...] [--bin ./bode] [--jobs N] [--failures] [--messages FILE] [--shard I/N]
//
// names are files of third_party/wasm-testsuite without .wast (default: all, `proposals/threads` and `legacy` too).
// The runner assembles the modules (wasm_text.mjs) and hands the engine binaries and a list of
// commands (wasmtest_host.js). `--bin node` checks the runner itself: Node passes the same suite.
// Assertions about the text format's own errors are left out: they never reach an engine.
// --messages writes the text of every error the engine threw, to compare engines.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Bytes, HEADER, assemble, constBytes, constant, nameBytes, parse, section, unsigned, vector } from './wasm_text.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SUITE = process.env.BODE_WASMTEST || path.join(ROOT, 'third_party/wasm-testsuite');
const args = process.argv.slice(2), names = [];
let bin = path.join(ROOT, 'bode'), jobs = 2, showFailures = false, messages, shard = [1, 1];
for (let i = 0; i < args.length; i++) {
  switch (args[i]) {
    case '--bin': bin = args[++i]; break;
    case '--jobs': jobs = Number(args[++i]); break;
    case '--failures': showFailures = true; break;
    case '--messages': messages = args[++i]; break;
    case '--shard': shard = args[++i].split('/').map(Number); break;
    default: names.push(args[i].replace(/\.wast$/, ''));
  }
}

/** The group a file is counted in. */
function groupOf(name) {
  if (name.startsWith('legacy/')) return 'legacy exceptions';
  if (name.startsWith('proposals/')) return name.split('/')[1];
  if (/^(simd|relaxed)_|^(i8x16|i16x8|i32x4)_/.test(name)) return 'SIMD';
  if (/64(-imports)?$/.test(name) && !/^[if]64$/.test(name) || /_mixed$/.test(name)) return 'memory64';
  if (/^(tag|throw|throw_ref|try_table)$/.test(name)) return 'exceptions';
  if (/^return_call/.test(name)) return 'tail calls';
  if (/^(array|struct|i31|ref_cast|ref_test|ref_eq|extern|br_on_cast|type-|binary-gc|cast)/.test(name)) return 'GC';
  if (/^(call_ref|ref_as|br_on|ref\b|local_init|type-equivalence|unreached-valid|instance)/.test(name)) return 'function references';
  return 'core 2.0';
}

// ---- from a .wast file to commands

const typeBytes = { i32: 0x7f, i64: 0x7e, f32: 0x7d, f64: 0x7c, v128: 0x7b };
const base64 = (bytes) => Buffer.from(bytes).toString('base64');
const utf8 = (b) => Buffer.from(b.s, 'latin1').toString('utf8');

/** Whether JavaScript can pass or compare these exactly. */
const plain = (c) => (c.either ? c.either.every(plain) : c.type !== 'v128' && !(c.type === 'f32' || c.type === 'f64') ? true : c.type === 'v128' ? false : !isNaNBits(c) && c.mask === (1n << BigInt(Number(c.type.slice(1)))) - 1n);
const isNaNBits = ({ type, bits }) => (type === 'f32' ? (bits & 0x7fffffffn) > 0x7f800000n : (bits & 0x7fffffffffffffffn) > 0x7ff0000000000000n);

/** Whether JavaScript never sees values of this type: references to exceptions. */
const hidden = (t) => [0x69, 0x74].includes(t.at(-1));

/** Checks in WebAssembly what JavaScript cannot see: vectors and the bits of NaNs. One module of checks for each module under test. */
class Checks {
  types = []; imports = []; functions = []; index = new Map();
  add(field, params, results, given, expected) {
    const type = [0x60, ...vector(params), ...vector(results)], key = `${field}|${type}`;
    if (!this.index.has(key)) { this.index.set(key, this.imports.length); this.types.push(type); this.imports.push(field); }
    this.functions.push({ target: this.index.get(key), results, given, expected });
    return `${this.functions.length - 1}`;
  }
  build() {
    const n = this.imports.length;
    const types = [[0x60, 0, 1, 0x7f], ...this.types];
    const same = (type, c, local) => {
      const get = [0x20, ...unsigned(local)], and = { i32: 0x71, f32: 0x71, i64: 0x83, f64: 0x83 }[type], asInt = { f32: [0xbc], f64: [0xbd] }[type] ?? [];
      if (type === 'v128') return [...get, ...constBytes({ type, bits: c.mask }), 0xfd, 0x4e, ...constBytes({ type, bits: c.bits & c.mask }), 0xfd, 0x23, 0xfd, 0x63];
      const int = type.replace('f', 'i');
      return [...get, ...asInt, ...constBytes({ type: int, bits: c.mask }), and, ...constBytes({ type: int, bits: c.bits & c.mask }), int === 'i32' ? 0x46 : 0x51];
    };
    const names = Object.fromEntries(Object.entries(typeBytes).map(([k, v]) => [v, k]));
    const bodies = this.functions.map(({ target, results, given, expected }) => {
      const body = [...vector(results.map((t) => [1, ...t])), ...given.flatMap(constBytes), 0x10, ...unsigned(target)];
      for (let i = results.length - 1; i >= 0; i--) body.push(0x21, ...unsigned(i));
      body.push(0x41, 1);
      if (expected) results.forEach((t, i) => {
        if (hidden(t)) { body.push(0x20, ...unsigned(i), 0xd1, 0x71); return; } // always null
        const options = expected[i].either ?? [expected[i]];
        body.push(...same(names[t[0]], options[0], i));
        for (const o of options.slice(1)) body.push(...same(names[t[0]], o, i), 0x72);
        body.push(0x71);
      });
      body.push(0x0b);
      return [...unsigned(body.length), ...body];
    });
    return [...HEADER, ...section(1, vector(types)), ...section(2, vector(this.imports.map((f, i) => [...nameBytes('m'), ...nameBytes(f), 0, ...unsigned(i + 1)]))),
      ...section(3, vector(this.functions.map(() => [0]))), ...section(7, vector(this.functions.map((_, i) => [...nameBytes(`${i}`), 0, ...unsigned(n + i)]))), ...section(10, vector(bodies))];
  }
}

function translate(file) {
  let script = parse(fs.readFileSync(file, 'latin1'));
  if (script[0]?.[0] === 'func') script = [['module', ...script]]; // a file may be one module without its frame
  const commands = [], checks = [], modules = new Map(), definitions = new Map();
  let current, left = 0;
  const push = (op, x, more) => { const c = { op, line: x.line, ...more }; commands.push(c); return c; };
  /** The binary of a (module ...) form. */
  const binary = (m) => {
    let i = 1;
    if (m[i] === 'definition') i++;
    if (typeof m[i] === 'string' && m[i][0] === '$') i++;
    const text = () => m.slice(i + 1).map((b) => b.s).join('');
    if (m[i] === 'binary') return { bytes: Buffer.from(text(), 'latin1'), exports: {} };
    if (m[i] === 'quote') { const [q] = parse(text()); return assemble(q?.[0] === 'module' ? q : ['module', ...parse(text())]); }
    return assemble(['module', ...m.slice(i)]);
  };
  const enter = (exports, name) => { current = { exports, checks: new Checks(), id: checks.length }; checks.push(current.checks); if (name) modules.set(name, current); return current.id; };
  const value = (x) => (x[0] === 'either' ? { either: x.slice(1).map(value) } : constant(x));
  const forHost = (c) => {
    if (c.either) return { either: c.either.map(forHost) };
    if (c.type === 'ref') return { type: 'ref', kind: c.kind, n: c.args[0] };
    return { type: c.type, bits: `${c.bits}` };
  };
  /** An action, checked by a function of its own when JavaScript cannot do it. */
  const action = (x, expected) => {
    const named = typeof x[1] === 'string', target = named ? modules.get(x[1]) : current;
    if (!target) throw new Error(`no module ${named ? x[1] : ''}`);
    const field = x[named ? 2 : 1], out = { module: target.id, field: utf8(field) };
    if (x[0] === 'get') return { ...out, get: true, expected: expected?.map(forHost) };
    const given = x.slice(named ? 3 : 2).map(constant), [params, results] = target.exports[field.s] ?? [];
    if (given.every(plain) && (expected ?? []).every(plain) && !results?.some((t) => t[0] === 0x7b || hidden(t))) return { ...out, args: given.map(forHost), expected: expected?.map(forHost) };
    const of = (c) => [typeBytes[(c.either?.[0] ?? c).type] ?? 0];
    return { ...out, check: target.checks.add(field.s, params ?? given.map(of), results ?? (expected ?? []).map(of), given, expected) };
  };
  for (const x of script) {
    switch (x[0]) {
      case 'module': {
        if (x[1] === 'instance') { const d = definitions.get(x[3]) ?? definitions.get(''); push('instance', x, { definition: d.at, id: enter(d.exports, x[2]) }); break; }
        const i = x[1] === 'definition' ? 2 : 1, name = typeof x[i] === 'string' && x[i][0] === '$' ? x[i] : '';
        const { bytes, exports } = binary(x);
        if (i === 2) { const d = { at: commands.length, exports }; definitions.set(name, d); definitions.set('', d); push('definition', x, { bytes: base64(bytes), at: d.at }); } else { const d = { at: commands.length, exports }; definitions.set(name, d); definitions.set('', d); push('module', x, { bytes: base64(bytes), id: enter(exports, name) }); }
        break;
      }
      case 'register': push('register', x, { as: utf8(x[1]), module: (x[2] ? modules.get(x[2]) : current).id }); break;
      case 'invoke': case 'get': push('action', x, action(x)); break;
      case 'assert_return': push('return', x, action(x[1], x.slice(2).map(value))); break;
      case 'assert_trap': case 'assert_exhaustion': case 'assert_exception':
        if (x[1][0] === 'module') push('uninstantiable', x, { bytes: base64(binary(x[1]).bytes), text: x[2].s }); else push(x[0].slice(7), x, { ...action(x[1]), text: x[2]?.s });
        break;
      case 'assert_unlinkable': push('unlinkable', x, { bytes: base64(binary(x[1]).bytes), text: x[2].s }); break;
      case 'assert_malformed': case 'assert_invalid': case 'assert_malformed_custom': case 'assert_invalid_custom':
        if (x[0] === 'assert_malformed' && x[1].includes('quote') || x[0].endsWith('custom')) left++; else push('invalid', x, { bytes: base64(binary(x[1]).bytes), text: x[2].s });
        break;
      default: throw new Error(`unknown command ${x[0]} in line ${x.line}`);
    }
  }
  return { commands, checks: checks.map((c) => (c.functions.length ? base64(c.build()) : '')), left };
}

// ---- running

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(path.join(SUITE, dir), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const name = path.join(dir, e.name);
    if (e.isDirectory()) { if (!/^\.|custom$/.test(e.name) && (names.length || !name.startsWith('proposals') || name === 'proposals' || name === 'proposals/threads')) walk(name); } else if (name.endsWith('.wast')) files.push(name.slice(0, -5));
  }
})('');
const wanted = (names.length ? files.filter((f) => names.some((n) => f === n || f.startsWith(`${n}/`) || (n.endsWith('*') && f.startsWith(n.slice(0, -1))))) : files).filter((_, i) => i % shard[1] === shard[0] - 1);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmtest-'));
process.on('exit', () => fs.rmSync(temp, { recursive: true, force: true }));

const groups = new Map(), log = [];
const count = (name, passed, run, left) => { const g = groups.get(groupOf(name)) ?? groups.set(groupOf(name), { files: 0, whole: 0, passed: 0, run: 0, left: 0 }).get(groupOf(name)); g.files++; if (passed === run) g.whole++; g.passed += passed; g.run += run; g.left += left; };
async function runFile(name) {
  let job;
  try { job = translate(path.join(SUITE, `${name}.wast`)); } catch (e) { count(name, 0, 1, 0); console.log(`${name}: runner: ${e.message}`); if (showFailures) console.log(e.stack.split('\n')[1]); return; }
  const input = path.join(temp, `${name.replaceAll('/', '_')}.json`);
  fs.writeFileSync(input, JSON.stringify(job));
  const child = spawn(bin, [path.join(ROOT, 'tools/wasmtest_host.js'), input], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  const timer = setTimeout(() => child.kill('SIGKILL'), 120000);
  const status = await new Promise((resolve) => { child.on('close', (code, signal) => resolve(signal ?? code)); });
  clearTimeout(timer);
  fs.rmSync(input);
  const total = job.commands.length;
  let result;
  try { result = JSON.parse(out); } catch { result = { passed: 0, failures: [`${status}: ${(err || out).trim().split('\n').slice(0, 3).join(' / ').slice(0, 300)}`], messages: [] }; }
  count(name, result.passed, total, job.left);
  if (messages) for (const m of result.messages) log.push(`${name}:${m}`);
  if (result.passed !== total) { console.log(`${name}: ${result.passed}/${total}`); for (const f of result.failures.slice(0, showFailures ? 1000 : 3)) console.log(`  ${f}`); }
}
const queue = [...wanted];
await Promise.all(Array.from({ length: jobs }, async () => { while (queue.length) await runFile(queue.shift()); }));
if (messages) fs.writeFileSync(messages, log.sort().join('\n') + '\n');
let passed = 0, run = 0, left = 0;
for (const [name, g] of [...groups].sort()) { console.log(`${name.padEnd(20)} ${g.passed}/${g.run} commands, ${g.whole}/${g.files} files${g.left ? `, ${g.left} about the text format left out` : ''}`); passed += g.passed; run += g.run; left += g.left; }
console.log(`${'all'.padEnd(20)} ${passed}/${run}, ${left} left out`);
