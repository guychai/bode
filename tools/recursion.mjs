// Lists the cycles of calls in src/ in which no function looks at the stack (src/stack.blood).
// Such recursion can use up the native stack. Usage: node tools/recursion.mjs
//
// It reads the text only: a call is `vm.f(`, `p.f(` or `c.f(` of a method, or `f(` of a function. The cycles
// it prints are either harmless for one of the reasons below or need a look at the stack.
import fs from 'node:fs';

/** Functions that look for others: all operations of a proxy get to `proxy_trap` before they go on with the target. */
const guards = /\b(stack_check|too_deep|proxy_trap)\(/;
/** Functions that call themselves only so often. */
const fine = new Map(Object.entries({
  'Compiler.annexb_walk': 'walks a tree that the parser made with more stack for each level', 'Compiler.find_names': 'the same',
  'Compiler.pattern_ids': 'the same', 'Compiler.pattern_names': 'the same', 'Compiler.declare_lexical_stmt': 'the same',
  'Parser.collect_bound_names': 'the same', 'Parser.early_lex_names': 'the same', 'RxComp.emit': 'the same', 'expr_text': 'the same',
  'Parser.ts_declare': 'what `declare` stands before is no other `declare`', 'number_to_units': 'once, for the sign', 'push_number': 'once, for the sign',
  'cal_days_in_month': 'once, with another month', 'reference_day': 'once, with another year',
  'Vm.has_own': 'contexts in contexts: each takes far more memory than stack', 'Vm.get_own_property': 'the same',
  'Vm.ctx_get': 'the same', 'Vm.ctx_set': 'the same', 'Vm.ctx_define': 'the same', 'Vm.ctx_keys': 'the same', 'Vm.delete_prop': 'the same',
  'Vm.to_string': 'once, with a primitive value', 'Vm.to_number': 'the same', 'Vm.to_property_key': 'the same', 'Vm.loose_equals': 'the same',
  'Vm.v8_template_function': 'a template of an addon in another', 'Vm.v8_apply_parents': 'the same', 'Vm.napi_die': 'ends the process',
  'Vm.ns_touch': 'the promise is resolved with undefined', 'Vm.v8_serve': 'an addon has a stack of its own, with a page at its end',
  'Compiler.class_inner_names': 'walks a tree that the parser made with more stack for each level', 'Parser.ts_statement': 'nothing but a declaration follows `export`',
  'Vm.v8_talk': 'an addon has a stack of its own, with a page at its end', 'Vm.napi_abort': 'an addon has a stack of its own, with a page at its end', 'Vm.ffi_serve': 'the same', 'Vm.ffi_die': 'ends the process',
  'Vm.v8_instance': 'a template of an addon in another',
  'Vm.gc': 'once, this time with names and code, which it then does not repeat',
}));

const receivers = { vm: ['Vm'], p: ['Parser', 'RxParser'], c: ['Compiler', 'RxComp'] };
const functions = new Map();
for (const file of fs.readdirSync('src')) {
  if (!file.endsWith('.blood') || /^node_lib_\d|_tables|_tests|zone_names|v8_table/.test(file)) continue;
  let current;
  for (const [i, text] of fs.readFileSync(`src/${file}`, 'utf8').split('\n').entries()) {
    const m = /^(?:pub |priv )?fn ([\w.]+)/.exec(text);
    if (m) functions.set(m[1], current = { place: `src/${file}:${i + 1}`, body: '' });
    if (current) current.body += (m ? text.slice(m[0].length) : text).replace(/\/\/.*$/, '').replace(/"(?:[^"\\$]|\\.)*"/g, '""') + '\n';
  }
}
const calls = new Map();
for (const [name, { body }] of functions) {
  const out = new Set();
  if (!guards.test(body) && !fine.has(name)) {
    for (const [, receiver, dot, callee] of body.matchAll(/(?:(\w+)\.|(\.)|(?<![\w.]))(\w+)\(/g)) {
      if (dot) continue;
      const own = name.split('.')[0];
      const types = receiver ? (receivers[receiver] ?? []).filter((type) => receiver === 'vm' || type === own) : [undefined];
      for (const type of types) { const to = type ? `${type}.${callee}` : callee; if (functions.has(to)) out.add(to); }
    }
  }
  calls.set(name, out);
}
// strongly connected components (Tarjan)
const index = new Map(), low = new Map(), stack = [], groups = [];
for (const root of functions.keys()) {
  if (index.has(root)) continue;
  const enter = (name) => { index.set(name, index.size); low.set(name, index.get(name)); stack.push(name); return [name, calls.get(name)[Symbol.iterator]()]; };
  const work = [enter(root)];
  while (work.length > 0) {
    const [name, rest] = work.at(-1), { value, done } = rest.next();
    if (!done) {
      if (!index.has(value)) work.push(enter(value));
      else if (stack.includes(value)) low.set(name, Math.min(low.get(name), index.get(value)));
      continue;
    }
    work.pop();
    if (work.length > 0) low.set(work.at(-1)[0], Math.min(low.get(work.at(-1)[0]), low.get(name)));
    if (low.get(name) !== index.get(name)) continue;
    const group = stack.splice(stack.indexOf(name));
    if (group.length > 1 || calls.get(name).has(name)) groups.push(group);
  }
}
/** The shortest cycle in a group. */
function shortest(group) {
  let best;
  for (const start of group) {
    const before = new Map(), queue = [start];
    search: for (const name of queue) {
      for (const next of calls.get(name)) {
        if (next === start) {
          const path = [name];
          while (path[0] !== start) path.unshift(before.get(path[0]));
          if (!best || path.length < best.length) best = path;
          break search;
        }
        if (group.includes(next) && !before.has(next)) { before.set(next, name); queue.push(next); }
      }
    }
  }
  return best;
}
let open = 0;
for (const group of groups.sort((a, b) => b.length - a.length)) {
  open++;
  console.log(`${group.length} functions, for example:\n  ${shortest(group).map((name) => `${name} (${functions.get(name).place})`).join('\n  ')}`);
}
console.log(`${open} groups of functions that may call each other without a look at the stack`);
process.exitCode = open > 0 ? 1 : 0;
