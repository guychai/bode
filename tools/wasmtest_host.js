'use strict';
// Runs the commands of one file of the WebAssembly core suite (see wasmtest.mjs) and prints a summary as JSON.
const { commands, checks } = JSON.parse(require('fs').readFileSync(process.argv[2], 'utf8'));

const bytesOf = (text) => Buffer.from(text, 'base64');
const print = () => {};
const spectest = {
  print, print_i32: print, print_i64: print, print_f32: print, print_f64: print, print_i32_f32: print, print_f64_f64: print,
  global_i32: new WebAssembly.Global({ value: 'i32' }, 666), global_i64: new WebAssembly.Global({ value: 'i64' }, 666n),
  global_f32: new WebAssembly.Global({ value: 'f32' }, 666.6), global_f64: new WebAssembly.Global({ value: 'f64' }, 666.6),
  table: new WebAssembly.Table({ initial: 10, maximum: 20, element: 'anyfunc' }), table64: new WebAssembly.Table({ initial: 10n, maximum: 20n, element: 'anyfunc', address: 'i64' }),
  memory: new WebAssembly.Memory({ initial: 1, maximum: 2 }), shared_memory: new WebAssembly.Memory({ initial: 1, maximum: 2, shared: true }),
};
// imported functions have a type once they are exported by a module: one that takes and exports them all
const wrap = (() => {
  const types = [[], [127], [126], [125], [124], [127, 125], [124, 124]], fields = ['print', 'print_i32', 'print_i64', 'print_f32', 'print_f64', 'print_i32_f32', 'print_f64_f64'];
  const name = (s) => [s.length, ...Buffer.from(s)], list = (l) => [l.length, ...l.flat()], section = (id, c) => (c.length < 128 ? [id, c.length, ...c] : [id, (c.length & 127) | 128, c.length >> 7, ...c]);
  const bytes = [0, 97, 115, 109, 1, 0, 0, 0, ...section(1, list(types.map((t) => [96, ...list(t), 0]))), ...section(2, list(fields.map((f, i) => [...name('m'), ...name(f), 0, i]))), ...section(7, list(fields.map((f, i) => [...name(f), 0, i])))];
  return new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(bytes)), { m: spectest }).exports;
})();
const registry = { __proto__: null, spectest: { ...spectest, ...wrap } };

const instances = [], definitions = [], checkers = [];
const hosts = new Map();
const host = (n) => hosts.get(n) ?? hosts.set(n, { host: n }).get(n);
const view = new DataView(new ArrayBuffer(8));
function toJs(c) {
  switch (c.type) {
    case 'i32': return Number(BigInt.asIntN(32, BigInt(c.bits)));
    case 'i64': return BigInt.asIntN(64, BigInt(c.bits));
    case 'f32': view.setUint32(0, Number(c.bits)); return view.getFloat32(0);
    case 'f64': view.setBigUint64(0, BigInt(c.bits)); return view.getFloat64(0);
    default: return c.kind === 'null' ? null : host(c.n);
  }
}
function matches(v, c) {
  if (c.either) return c.either.some((e) => matches(v, e));
  if (c.type !== 'ref') return Object.is(v, toJs(c));
  switch (c.kind) {
    case 'null': return v === null;
    case 'func': return typeof v === 'function';
    case 'i31': return typeof v === 'number';
    case 'extern': case 'host': return c.n === undefined ? v !== null : v === host(c.n);
    default: return v !== null && (typeof v === 'object' || typeof v === 'number');
  }
}
const instantiate = (module) => new WebAssembly.Instance(module, registry).exports;
function act(c) {
  const exports = instances[c.module];
  if (c.get) return exports[c.field].value;
  if (c.check === undefined) return exports[c.field](...c.args.map(toJs));
  checkers[c.module] ??= new WebAssembly.Instance(new WebAssembly.Module(bytesOf(checks[c.module])), { m: exports }).exports;
  return checkers[c.module][c.check]();
}

const failures = [], messages = [];
let passed = 0;
const show = (v) => (Array.isArray(v) ? `[${v.map(show).join(', ')}]` : typeof v === 'bigint' ? `${v}n` : typeof v === 'object' && v !== null ? 'an object' : String(v));
/** Expects `f` to throw an error of one of the classes. */
function throws(c, f, ...classes) {
  let v;
  try { v = f(); } catch (e) {
    messages.push(`${c.line} [${c.text ?? ''}] ${e instanceof Error ? `${e.name}: ${e.message}` : show(e)}`);
    return classes.some((k) => e instanceof k) ? '' : `expected ${classes[0].name} (${c.text}), not ${e?.stack ?? e}`;
  }
  return `expected ${classes[0].name} (${c.text}), returned ${show(v)}`;
}
function run(c) {
  switch (c.op) {
    case 'definition': definitions[c.at] = new WebAssembly.Module(bytesOf(c.bytes)); return '';
    case 'module': instances[c.id] = undefined; { const m = new WebAssembly.Module(bytesOf(c.bytes)); definitions[commands.indexOf(c)] = m; instances[c.id] = instantiate(m); } return '';
    case 'instance': instances[c.id] = instantiate(definitions[c.definition]); return '';
    case 'register': registry[c.as] = instances[c.module]; return '';
    case 'action': act(c); return '';
    case 'return': {
      const v = act(c);
      if (c.check !== undefined) return v === 1 ? '' : `${c.field}: check ${c.check} is ${v}`;
      const n = c.expected.length;
      const ok = n === 0 ? v === undefined : n === 1 ? matches(v, c.expected[0]) : Array.isArray(v) && v.length === n && v.every((e, i) => matches(e, c.expected[i]));
      return ok ? '' : `${c.field}(${c.args ? c.args.map((a) => show(toJs(a))).join(', ') : ''}) is ${show(v)}, not ${JSON.stringify(c.expected)}`;
    }
    case 'trap': return throws(c, () => act(c), WebAssembly.RuntimeError);
    case 'exhaustion': return throws(c, () => act(c), RangeError);
    case 'exception': return throws(c, () => act(c), WebAssembly.Exception);
    case 'invalid': {
      const bytes = bytesOf(c.bytes);
      return throws(c, () => new WebAssembly.Module(bytes), WebAssembly.CompileError) || (WebAssembly.validate(bytes) ? 'validate says true' : '');
    }
    case 'unlinkable': { const m = new WebAssembly.Module(bytesOf(c.bytes)); return throws(c, () => instantiate(m), WebAssembly.LinkError, TypeError); }
    case 'uninstantiable': { const m = new WebAssembly.Module(bytesOf(c.bytes)); return throws(c, () => instantiate(m), WebAssembly.RuntimeError, RangeError); }
    default: return `unknown command ${c.op}`;
  }
}
for (const c of commands) {
  let problem;
  try { problem = run(c); } catch (e) { problem = `${c.op} ${c.field ?? ''}: ${e?.stack ? `${e.name}: ${e.message}` : show(e)}`; }
  if (problem) failures.push(`${c.line}: ${problem.split('\n').slice(0, 3).join(' ')}`); else passed++;
}
process.stdout.write(JSON.stringify({ passed, failures, messages }));
