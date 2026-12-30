#!/usr/bin/env node
// Random programs of several modules that import from each other, with and without the JIT and in Node: what an imported name says before it has a value, while others
// change it, through names given anew, `export *` and namespaces, in circles, and when the same code is loaded again and again.
//
//   node tools/modulefuzz.mjs [--seed N] [--count N] [--jobs N] [--bin PATH] [--node PATH | --no-node] [--keep DIR] [--every] [--show]
//
// Each program is a folder with its modules and `main.js`, which loads them: as files, or as modules of node:vm, some of them in contexts of their own, which are dropped
// again and collected. With --every machine code looks at what it believes before each instruction. With --show the program of --seed is printed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expectJit } from './jit_check.mjs';
import { expectSource } from './lint_src.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
for (const a of args) if (a.startsWith('--') && !['--seed', '--count', '--jobs', '--bin', '--node', '--no-node', '--keep', '--every', '--show'].includes(a)) throw new Error(`unknown option ${a}`);
const option = (name, or) => (args.includes(name) ? args[args.indexOf(name) + 1] : or);
const first = Number(option('--seed', 1)), count = Number(option('--count', 100)), jobs = Number(option('--jobs', 2));
const bode = path.resolve(option('--bin', path.join(root, 'bode'))), node = args.includes('--no-node') ? undefined : option('--node', process.execPath);

/** Numbers that depend only on the seed. */
class Dice {
  constructor(seed) { this.s = (seed * 2654435761) >>> 0 || 1; for (let i = 0; i < 8; i++) this.next(); }
  next() { this.s ^= this.s << 13; this.s >>>= 0; this.s ^= this.s >>> 17; this.s ^= this.s << 5; this.s >>>= 0; return this.s / 4294967296; }
  int(n) { return Math.floor(this.next() * n); }
  of(list) { return list[this.int(list.length)]; }
  chance(p) { return this.next() < p; }
}

const VALUES = ['0', '1', '-1', '7', '-0', '1.5', '2147483647', '1e10', 'NaN', '"a"', '"text"', '""', 'true', 'false', 'null', 'undefined', '12n', 'Symbol("s")', '[1, 2, 3]', '["x"]',
  '{ p: 1, q: "q" }', '{ p: 2 }', '(x) => x + 1', '(x) => [x, "f"].join()', 'class { constructor(x) { this.p = x; } get() { return this.p; } }', 'new Map([[1, 2]])'];

// (No module may fail at its top: where one of a circle with `await` does, `import()` of the others is fulfilled in Node and rejected in bode, as test262 has it.
// See "A difference on purpose" in docs/ARCHITECTURE.md. So the names of a namespace that have no value yet do not end this.)
/** What the modules use of main.js: `say`, `hot` and the changes of all modules. */
const MAIN = `'use strict';
const lines = [];
const show = (v, d = 0) => {
  if (typeof v === 'string') return v.length > 60 ? v.length + v.slice(0, 60) : v;
  if (typeof v === 'function') return v.prototype && 'get' in v.prototype ? 'class' : 'function';
  if (typeof v !== 'object' || v === null) return Object.is(v, -0) ? '-0' : String(v) + typeof v;
  // (of a name of a namespace without a value Node says one thing at first and another once the function is hot, bode always the first)
  if (v instanceof Error || typeof v.stack === 'string') return v.name + ':' + (process.env.MODULEFUZZ_NODE ? v.message.replace(/^(\\S+) is not defined$/, "Cannot access '$1' before initialization") : v.message);
  if (d > 1) return 'deep';
  if (Array.isArray(v)) return '[' + v.slice(0, 8).map((x) => show(x, d + 1)).join() + ']' + v.length;
  // (a namespace refuses that as long as one of its names has no value)
  let keys; try { keys = Object.keys(v); } catch (e) { return show(e); }
  return Object.prototype.toString.call(v) + '{' + keys.slice(0, 12).map((k) => { let x; try { x = v[k]; } catch (e) { x = e; } return k + ':' + show(x, d + 1); }).join() + '}';
};
const say = (what, v) => { if (lines.length < 5000) lines.push(what + '=' + show(v)); };
/** Calls a function until it is hot, and says what it gave whenever that is something else. */
const hot = (what, f, n) => {
  let was, same = 0;
  for (let i = 0; i < n; i++) {
    let r;
    try { r = f(i, i & 3); } catch (e) { r = e; }
    const text = show(r);
    if (text !== was) { if (lines.length < 5000) lines.push(what + ' ' + i + '=' + text); was = text; if (++same > 40) return; }
  }
};
Object.assign(globalThis, { say, hot, shared: { turn: 0 } });
`;

class Program {
  constructor(seed) {
    const r = this.r = new Dice(seed);
    this.vm = r.chance(0.35);
    const n = 2 + r.int(4);
    this.mods = Array.from({ length: n }, (_, i) => ({ i, own: [], names: new Map(), stars: [], head: [], atoms: [], reads: [] }));
    for (const m of this.mods) this.declare(m);
    for (const m of this.mods) this.pass(m);
    // names that come through \`export *\`, which gives no default
    for (let more = true; more;) {
      more = false;
      for (const m of this.mods) for (const j of m.stars) for (const [k, v] of this.mods[j].names) if (k !== 'default' && !m.names.has(k)) { m.names.set(k, v); more = true; }
    }
    for (const m of this.mods) this.take(m);
    this.files = Object.fromEntries(this.mods.map((m) => [`m${m.i}.mjs`, this.write(m)]));
    this.files['main.js'] = this.main();
  }

  /** Bindings of a module, of all kinds; some are changed by \`move\`. */
  declare(m) {
    const r = this.r;
    for (let k = 0, n = 2 + r.int(r.chance(0.2) ? 14 : 6); k < n; k++) {
      const name = `v${m.i}_${k}`, kind = r.of(['const', 'const', 'let', 'let', 'let', 'var', 'function', 'function', 'class', 'late']), moves = kind !== 'const' && r.chance(0.5);
      const out = r.of(['inline', 'list', 'as']), as = out === 'as' ? `w${m.i}_${k}` : name;
      m.own.push({ name, kind, moves, out, as, value: r.of(VALUES) });
      m.names.set(as, name);
    }
    if (r.chance(0.6)) { m.names.set('default', 'd'); m.default = r.of(['value', 'function', 'as']); m.defaultMoves = m.default !== 'value' && r.chance(0.5); m.defaultValue = r.of(VALUES); }
  }

  /** What it passes on of others. */
  pass(m) {
    const r = this.r;
    for (let k = 0; k < 3; k++) {
      if (!r.chance(0.4)) continue;
      const j = r.int(this.mods.length), from = this.mods[j];
      if (j === m.i) continue;
      switch (r.int(3)) {
        case 0: if (!m.stars.includes(j)) { m.stars.push(j); m.head.push(`export * from './m${j}.mjs';`); } break;
        case 1: { const as = `s${m.i}_${k}`; m.names.set(as, `ns${j}`); m.head.push(`export * as ${as} from './m${j}.mjs';`); break; }
        default: { const o = r.of(from.own), as = `p${m.i}_${k}`; m.names.set(as, o.name); m.head.push(`export { ${o.as} as ${as} } from './m${j}.mjs';`); }
      }
    }
  }

  /** Its imports, and the expressions that these and its own bindings give. */
  take(m) {
    const r = this.r;
    for (const o of m.own) m.atoms.push(o.name);
    const others = this.mods.filter((x) => x !== m || r.chance(0.2));
    for (const o of others) {
      if (r.chance(0.15)) continue;
      const names = [...o.names.keys()], wanted = names.filter(() => r.chance(0.6)), list = [];
      for (const k of wanted) { const as = `i${m.i}_${o.i}_${k}`; list.push(`${k} as ${as}`); m.atoms.push(as, as); if (/^s/.test(k)) m.atoms.push(...this.members(as, o, k)); }
      if (list.length || r.chance(0.3)) m.head.push(`import { ${list.join(', ')} } from './m${o.i}.mjs';`);
      if (r.chance(0.5)) { const ns = `n${m.i}_${o.i}`; m.head.push(`import * as ${ns} from './m${o.i}.mjs';`); m.atoms.push(ns, `${ns}.missing`, `${ns}?.none?.x`); for (const k of names) if (r.chance(0.6)) m.atoms.push(`${ns}.${k}`, `${ns}.${k}`); }
    }
    for (let i = m.head.length - 1; i > 0; i--) { const j = r.int(i + 1); [m.head[i], m.head[j]] = [m.head[j], m.head[i]]; }
  }
  members(as, o, k) { const from = Number(o.names.get(k).slice(2)); return [...this.mods[from].names.keys()].filter(() => this.r.chance(0.4)).map((x) => `${as}.${x}`); }

  expr(m, d = 0) {
    const r = this.r, a = () => r.of(m.atoms), e = () => this.expr(m, d + 1);
    if (d > 2 || r.chance(0.2)) return r.chance(0.85) ? a() : r.of(['i', 'x', '1', '"s"']);
    switch (r.int(24)) {
      case 0: return `(typeof ${a()})`;
      case 1: case 2: return `(${e()} + ${e()})`;
      case 3: return `(${e()} ${r.of(['===', '!==', '==', '<', '>='])} ${e()})`;
      case 4: return `(${e()} ? ${e()} : ${e()})`;
      case 5: case 6: case 7: return `${a()}(${e()})`;
      case 8: return `new ${a().replaceAll('?.', '.')}(${e()}).p`;
      case 9: return `${a()}.length`;
      case 10: return `${a()}?.p`;
      case 11: return `[${a()}, ${e()}, ${a()}]`;
      case 12: return `[...${a()}]`;
      case 13: return `((list) => { list.push(...${a()}); return list; })([i])`;
      case 14: return `((v) => { switch (v) { case ${a()}: return 'one'; case ${a()}: return 'two'; case ${a()}: return 'three'; default: return 'no'; } })(${e()})`;
      case 15: return `\`\${${a()}}-\${${a()}}\``;
      case 16: return `(() => ${e()})()`;
      case 17: return `[${a()}, move${m.i}(i), ${a()}]`;
      case 18: return `(${e()} ${r.of(['&&', '||', '??'])} ${e()})`;
      case 19: return `(${e()} ${r.of(['-', '*', '|', '&', '>>>', '%'])} ${e()})`;
      case 20: return `(${a()} instanceof Object)`;
      case 21: return `((s) => { for (let k = 0; k < 5; k++) { s = s + ${a()}; } return s; })(${r.of(['0', '""'])})`;
      case 22: return `((s) => { for (let k = 0; k < 4; k++) { if (k === x) move${m.i}(k); s.push(${a()}); } return s; })([])`;
      default: return r.chance(0.3) ? this.assign(m, a().replaceAll('?.', '.')) : `Object.is(${a()}, ${a()})`;
    }
  }

  /** An assignment. A `const` is asked for first: before its declaration has run, Node has another error for `x = i` alone. See "A difference on purpose" in docs/ARCHITECTURE.md. */
  assign(m, to) { return m.own.some((o) => o.name === to && o.kind === 'const') ? `(typeof ${to}, ${to} = i)` : `(${to} = i)`; }

  /** Statements that give `name` another value. */
  change(name) {
    const r = this.r, v = r.of(VALUES), w = r.of(VALUES);
    return r.of([`${name} = ${v};`, `${name} = k % 2 ? ${v} : ${w};`, `[${name}] = [${v}];`, `({ a: ${name} = ${v} } = {});`, `[...${name}] = [k, ${v}];`, `for (${name} of [${v}, ${w}]);`, `for (${name} in { a: 1, b: 2 });`,
      `(${name}) = ${v};`, `(() => { ${name} = ${v}; })();`, `if (typeof ${name} === 'number') ${name}++; else ${name} = ${v};`, `${name} ||= ${v};`, `${name} &&= ${v};`, `${name} = { p: k };`]);
  }

  write(m) {
    const r = this.r, body = [], list = [];
    for (const o of m.own) {
      const ex = o.out === 'inline' ? 'export ' : '';
      if (o.out !== 'inline') list.push(o.as === o.name ? o.name : `${o.name} as ${o.as}`);
      if (o.kind === 'function') body.push(`${ex}function ${o.name}(x) { return ${r.of(['x', '1', `[x, '${o.name}']`, 'typeof x', 'x + 1'])}; }`);
      else if (o.kind === 'class') body.push(`${ex}class ${o.name} { static length = 2; p = ${r.int(9)}; get() { return this.p; } }`);
      else if (o.kind === 'late') body.push(`${ex}let ${o.name};`);
      else body.push(`${ex}${o.kind} ${o.name} = ${o.value};`);
    }
    if (m.default === 'value') body.push(`export default ${m.defaultValue.startsWith('{') || m.defaultValue.startsWith('class') ? `(${m.defaultValue})` : m.defaultValue};`);
    if (m.default === 'function') body.push(`export default function d${m.i}(x) { return 'd' + x; }`);
    if (m.default === 'as') { body.push(`let d${m.i} = ${m.defaultValue};`); list.push(`d${m.i} as default`); }
    const reads = 2 + r.int(4);
    for (let k = 0; k < reads; k++) body.push(`function r${m.i}_${k}(i, x) { ${r.chance(0.3) ? `const was = ${this.expr(m, 2)}; ` : ''}return ${this.expr(m)}; }`);
    // some of it runs while others have not run yet
    for (let k = 0; k < reads; k++) if (r.chance(0.4)) body.push(`hot('m${m.i} r${k}', r${m.i}_${k}, ${r.of([1, 30, 400, 2000])});`);
    if (r.chance(0.3)) body.push(`move${m.i}(${r.int(4)});`);
    if (r.chance(0.2)) body.push('await 0;');
    for (let i = body.length - 1; i > 0; i--) if (r.chance(0.5)) { const j = r.int(i + 1); [body[i], body[j]] = [body[j], body[i]]; }
    const moved = m.own.filter((o) => o.moves).map((o) => `    ${r.chance(0.3) ? `if (k % 3 === ${r.int(3)}) ` : ''}{ ${this.change(o.name)} }`);
    if (m.defaultMoves) moved.push(`    ${this.change(`d${m.i}`)}`);
    const eval_ = r.chance(0.1) ? `export const asked${m.i} = (text) => eval(text);\n` : '';
    return `${m.head.join('\n')}\n${body.join('\n')}\n${eval_}let moves${m.i} = 0;\nexport function move${m.i}(k) {\n  try {\n    if (++moves${m.i} > 60) return 0;\n${moved.join('\n')}\n  } catch (e) { return e; }\n  return k;\n}
export { ${[...list, ...Array.from({ length: reads }, (_, k) => `r${m.i}_${k}`)].join(', ')} };\nsay('ran', ${m.i});\n`;
  }

  main() {
    const r = this.r, steps = [];
    for (let k = 0; k < 14; k++) {
      const i = r.int(this.mods.length);
      steps.push(r.of([`all(${i}, ${r.of([20, 300, 1500])});`, `all(${i}, ${r.of([300, 1500])});`, `move(${i}, ${r.int(5)});`, `say('space', mods[${i}]);`]));
    }
    const go = `async function go(mods) {
  const all = (i, n) => { for (const k of Object.keys(mods[i])) if (k.startsWith('r' + i + '_')) hot(k, mods[i][k], n); };
  const move = (i, k) => { try { say('move' + i, mods[i]['move' + i](k)); } catch (e) { say('move', e); } };
  for (let turn = 0; turn < 2; turn++) {
    ${steps.join('\n    ')}
  }
}
`;
    const order = this.mods.map((m) => m.i).sort(() => r.next() - 0.5);
    const end = `require('node:fs').writeFileSync(1, lines.join('\\n') + '\\n'); process.exit(0);`;
    if (!this.vm) {
      const again = r.int(4);
      return `${MAIN}${go}(async () => {
  for (let again = 0; again < ${1 + again}; again++) {
    const mods = [];
    for (const i of ${JSON.stringify(order)}) { try { mods[i] = await import('./m' + i + '.mjs' + (again ? '?' + again : '')); } catch (e) { say('import', e); mods[i] = {}; } }
    await go(mods);
  }
})().catch((e) => say('end', e)).then(() => { ${end} });\n`;
    }
    return `// Flags: --experimental-vm-modules --expose-gc
${MAIN}${go}const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
const texts = ${JSON.stringify(order)}.map((i) => ['./m' + i + '.mjs', fs.readFileSync(path.join(__dirname, 'm' + i + '.mjs'), 'utf8')]);
async function once(k) {
  const context = k % 3 === 1 ? vm.createContext({ say, hot }) : undefined, made = new Map(), mods = [];
  for (const [name, text] of texts) made.set(name, new vm.SourceTextModule(text, { context, identifier: name }));
  for (const [name, m] of made) { try { if (m.status === 'unlinked') await m.link((other) => made.get(other)); await m.evaluate(); } catch (e) { say(name, e); } }
  for (const [name, m] of made) mods[name.slice(3, -4)] = m.namespace;
  await go(mods);
}
(async () => { for (let k = 0; k < ${3 + r.int(6)}; k++) { await once(k); if (k % 2) gc(); } })().catch((e) => say('end', e)).then(() => { ${end} });\n`;
  }
}

/** Runs a program: what it says and how it ends. */
const run = (bin, dir, flags, env) => new Promise((done) => {
  const to = path.join(dir, 'out'), fd = fs.openSync(to, 'w');
  const child = spawn(bin, [...flags, path.join(dir, 'main.js')], { env: { ...process.env, NODE_NO_WARNINGS: '1', ...env }, stdio: ['ignore', fd, fd] });
  fs.closeSync(fd);
  const timer = setTimeout(() => child.kill('SIGKILL'), 60000);
  child.on('close', (code, signal) => {
    clearTimeout(timer);
    // (a program that dies of an error shows places in Node's library, whose lines are not ours)
    const out = fs.readFileSync(to, 'utf8').replace(/(node:[\w/]+):\d+(?::\d+)?/g, '$1');
    done(`${out}\nend ${signal ?? code}`);
    fs.rmSync(to);
  });
});

/** The first line in which two texts differ. */
const differ = (a, b) => {
  const [x, y] = [a.split('\n'), b.split('\n')], i = x.findIndex((l, k) => l !== y[k]);
  return i < 0 ? `  only more lines\n    ${y[x.length]}` : `  line ${i + 1}\n    ${x[i].slice(0, 240)}\n    ${(y[i] ?? '').slice(0, 240)}`;
};

const EVERY = args.includes('--every') ? 'check:2' : 'check';
const MODES = [['always', { BODE_JIT: 'always' }], ['check', { BODE_JIT: `always,${EVERY}` }], ['jit', {}], ['off', { BODE_JIT: 'off' }]];
if (args.includes('--show')) { for (const [name, text] of Object.entries(new Program(first).files)) console.log(`// ---- ${name}\n${text}`); process.exit(0); }
if (fs.existsSync(bode) && bode.startsWith(root)) expectSource();
expectJit(bode);
const dir = option('--keep', fs.mkdtempSync(path.join(os.tmpdir(), 'modulefuzz-')));
let next = first, bad = 0;
await Promise.all(Array.from({ length: jobs }, async () => {
  while (next < first + count) {
    const seed = next++, program = new Program(seed), at = path.join(dir, `p${seed}`);
    fs.mkdirSync(at, { recursive: true });
    for (const [name, text] of Object.entries(program.files)) fs.writeFileSync(path.join(at, name), text);
    const flags = program.vm ? ['--experimental-vm-modules', '--expose-gc'] : [], results = [];
    if (node) results.push(['node', await run(node, at, flags, { MODULEFUZZ_NODE: '1' })]);
    for (const [name, env] of MODES) results.push([name, await run(bode, at, flags, env)]);
    const odd = results.slice(1).filter(([, text]) => text !== results[0][1]);
    if (odd.length) { bad++; console.log(`seed ${seed}: ${odd.map(([n]) => n).join(', ')} not as ${results[0][0]}\n${differ(results[0][1], odd[0][1])}`); } else fs.rmSync(at, { recursive: true });
  }
}));
if (!args.includes('--keep') && !bad) fs.rmSync(dir, { recursive: true });
console.log(`${count} programs, ${bad} with a difference${bad ? `, in ${dir}` : ''}`);
process.exit(bad ? 1 : 0);
