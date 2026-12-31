#!/usr/bin/env node
// Refuses what the compiler lets pass in src/ and what is known to go wrong. test262.mjs, nodetest.mjs and jitfuzz.mjs run it first.
//
//   node tools/lint_src.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const RULES = [
  // A vector without a capacity is taken for a constant, and its clone shares the memory. The elements of a short array lie in the array itself, in such a vector.
  { find: /\belems\s*\.\s*(?:clone)\s*\(/, say: 'the clone of a list of elements may share its memory: use vm.elems_copy(o)' },
];

// `vm.jit.words` is shared by all of the JIT, and each file names its places in it. These take more than one.
const WORDS = { THIS: 2, UNDEF: 2, CHARS: 128, LENGTH: 2, KEY: 2, VALUE: 2, ARROW: 2, REACTION: 6, THENLESS: 32, BARE: 32, GROW: 64, SCOPES: 26, VIEW: 3, BESIDE: 16, RAW: 96, WIDE: 7, DAY: 20 };

/** The fields of a struct of the engine, as [name, type]. */
function fieldsOf(text, name) {
  const body = new RegExp(`^(?:pub |priv )?struct ${name}(?:<[^>]*>)? \\{\\n(.*?)^\\}`, 'ms').exec(text)?.[1] ?? '';
  return [...body.replace(/\/\/.*$/gm, '').matchAll(/(?:^ {4}|, )([a-z]\w*): ([^=\n]*?)(?=,\s|\s*=|\s*$)/gm)].map(([, field, type]) => [field, type]);
}
// Parts of the engine that image_tables.blood takes over field by field, and what lies there in tables that are taken over with everything in them.
const PARTS = { 'vm': 'Vm', 'vm.heap': 'Heap', 'vm.tidy': 'Tidy', 'vm.rx': 'RxState', 'vm.bufs': 'BufHeap', 'vm.node': 'NodeState' }, ITEMS = ['Obj', 'JsStr', 'FuncProto', 'ShapeInfo', 'Ic'], PLAIN = ['Op', 'Value'];
/** A field that an engine from the image lacks would only show later, somewhere else. */
function lintTables(texts) {
  const problems = [], file = texts.get('image_tables.blood'), all = [...texts.values()].join('\n');
  const say = (text) => problems.push(`src/image_tables.blood: ${text}`), engine = /^fn Tables\.engine.*?^\}/ms.exec(file)?.[0] ?? '';
  for (const [at, name] of Object.entries(PARTS)) {
    const fields = fieldsOf(all, name).map(([field]) => field), fresh = [...file.matchAll(new RegExp(`^/// {5}new in ${at}: ([\\w ]+)`, 'gm'))].flatMap((m) => m[1].split(' '));
    if (fields.length < 5) say(`struct ${name} is not found`);
    for (const field of fields) {
      const set = new RegExp(`\\b${at.replace('.', '\\.')}\\.${field}(?: = |\\.push\\()`).test(engine) || `${at}.${field}` in PARTS;
      if (!set && !fresh.includes(field)) say(`${at}.${field} is neither taken over in Tables.engine nor named among what is new in each engine`);
      if (set && fresh.includes(field)) say(`${at}.${field} is said to be new in each engine, but it is taken over`);
    }
    for (const field of fresh) if (!fields.includes(field)) say(`there is no ${at}.${field}`);
  }
  const make = ['settle_for_copies', 'fill_tables'].map((name) => new RegExp(`^fn Vm\\.${name}.*?^\\}`, 'ms').exec(file)?.[0] ?? '').join('\n');
  for (const name of ITEMS) {
    const fields = fieldsOf(all, name);
    if (fields.length === 0 && !new RegExp(`struct ${name}\\b`).test(all)) say(`struct ${name} is not found`);
    for (const [field, type] of fields) if (/\b(?:Vec|Map|Set|str|buf|Option|Bytes)\b/.test(type) && !new RegExp(`\\]\\.${field}\\)`).test(make)) say(`${name}.${field} has memory of its own, which Vm.fill_tables does not make constant`);
  }
  const kinds = /^pub enum Kind \{\n(.*?)^\}/ms.exec(all)?.[1] ?? '';
  if (kinds === '') say('enum Kind is not found');
  for (const [, name, inside] of kinds.matchAll(/^ {4}(\w+) ?[{(]([^\n]*)[)}],$/gm)) if (/\b(?:Vec|Map|Set|str|buf|Bytes)\b/.test(inside) && !make.includes(`.${name} {`)) say(`objects of kind ${name} have memory of their own, which Vm.fill_tables does not look for`);
  for (const name of PLAIN) if (!new RegExp(`@derive\\((?:\\w+, )*Copy\\b[^\\n]*\\n(?:///?[^\\n]*\\n)*(?:pub )?enum ${name}\\b`).test(all)) say(`${name} is no longer a plain value, but items of tables that are mapped have it`);
  return problems;
}

/** Numbers of the functions of `sys` that two have, or that call_native() takes for the stubs of V8's functions. */
function lintNumbers(texts) {
  const problems = [], taken = new Map(), all = [...texts.values()].join('\n');
  const number = (name) => +(new RegExp(`const ${name}: u32 = (\\d+)`).exec(all)?.[1] ?? NaN);
  const base = number('N_NODE'), first = number('N_V8_TRAP') - base, last = number('N_V8_CALL') - base;
  if (!(first <= last)) return ['the numbers of the stubs of V8 are not found'];
  for (const [, name, id] of (texts.get('node_bind.blood') ?? '').matchAll(/\("(\w+)", (\d+)\)/g)) {
    if (+id >= first && +id <= last) problems.push(`src/node_bind.blood: sys.${name} has the number ${id}, which belongs to the stubs of V8's functions`);
    if (taken.has(id)) problems.push(`src/node_bind.blood: sys.${name} has the number of sys.${taken.get(id)}`);
    taken.set(id, name);
  }
  return problems;
}

/** What is wrong, a line for each. */
export function lintSource(dir = src) {
  const problems = [], words = [], texts = new Map();
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.blood') || f.startsWith('node_lib')) continue;
    texts.set(f, fs.readFileSync(path.join(dir, f), 'utf8'));
    texts.get(f).split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '');
      for (const { find, say } of RULES) if (find.test(code)) problems.push(`src/${f}:${i + 1}: ${say}`);
      const [, name, at] = /\bconst WORDS_([A-Z_]+): \w+ = (\d+)/.exec(code) ?? [];
      for (let k = 0; name && k < (WORDS[name] ?? 1); k++) {
        const other = words[+at + k];
        if (other) problems.push(`src/${f}:${i + 1}: word ${+at + k} of vm.jit.words is that of WORDS_${other}, too`);
        words[+at + k] = name;
      }
    });
  }
  return [...problems, ...lintNumbers(texts), ...lintTables(texts)];
}

/** Ends the program if there is something. */
export function expectSource() {
  const problems = lintSource();
  for (const p of problems) console.error(p);
  if (problems.length) process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) expectSource();
