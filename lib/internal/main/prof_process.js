'use strict';
// --prof-process: tells from the log of --prof where the time went. The options, the report and the JSON of --preprocess
// are those of V8's tick processor.
const JS = 0, GC = 1, PARSER = 2, BYTECODE_COMPILER = 3, COMPILER = 4, OTHER = 5, EXTERNAL = 6, IDLE = 8;
const kCutoff = 1; // percent below which a caller is not shown
const print = (text) => console.log(text);
const flag = (value) => value === 'true' || value === '1';

/** option → [setting, value when none is given or a function that reads it, description] */
const options = {
  '__proto__': null,
  '-ni': ['excluded', IDLE, 'Ignore ticks from the IDLE VM state'],
  '-j': ['state', JS, 'Show only ticks from JS VM state'],
  '-g': ['state', GC, 'Show only ticks from GC VM state'],
  '-p': ['state', PARSER, 'Show only ticks from PARSER VM state'],
  '-b': ['state', BYTECODE_COMPILER, 'Show only ticks from BYTECODE_COMPILER VM state'],
  '-c': ['state', COMPILER, 'Show only ticks from COMPILER VM state'],
  '-o': ['state', OTHER, 'Show only ticks from OTHER VM state'],
  '-e': ['state', EXTERNAL, 'Show only ticks from EXTERNAL VM state'],
  '--call-graph-size': ['depth', 5, 'Set the call graph size'],
  '--ignore-unknown': ['ignoreUnknown', true, 'Exclude ticks of unknown code entries from processing'],
  '--range': ['range', 'auto,auto', 'Specify the range limit as [start],[end]'],
  '--source-map': ['sourceMap', null, 'Specify the source map that should be used for output'],
  '--only-summary': ['summary', true, 'Print only tick summary, exclude other information'],
  '--preprocess': ['json', true, 'Preprocess for consumption with web interface'],
};
for (const [name, same] of [['--js', '-j'], ['--gc', '-g'], ['--compiler', '-c'], ['--other', '-o'], ['--external', '-e']]) options[name] = options[same];
// about builds and machines of V8, which make no difference here
for (const name of ['separate-ic', 'separate-bytecodes', 'separate-builtins', 'separate-stubs', 'separate-sparkplug-handlers']) options[`--${name}`] = ['ignored', flag, 'Without effect'];
for (const name of ['linux', 'windows', 'mac', 'nm', 'objdump', 'readelf', 'target', 'apk-embedded-library', 'use-bigint-addresses']) options[`--${name}`] = ['ignored', true, 'Without effect'];

function usage() {
  print('Cmdline args: [options] [log-file-name]\nDefault log file name is "v8.log".\n');
  print('Options:');
  const shown = new Set();
  for (const option of Object.values(options)) {
    if (shown.has(option)) continue;
    shown.add(option);
    print(`  ${Object.keys(options).filter((n) => options[n] === option).join(', ').padEnd(20)} ${option[2]}`);
  }
  process.exit(2);
}
function settings(args) {
  const out = { file: 'v8.log', state: undefined, excluded: undefined, depth: 5, ignoreUnknown: false, range: 'auto,auto', sourceMap: null, summary: false, json: false };
  for (const arg of args) {
    if (arg[0] !== '-') { out.file = arg; continue; }
    const eq = arg.indexOf('='), name = eq < 0 ? arg : arg.slice(0, eq), given = eq < 0 ? null : arg.slice(eq + 1), option = options[name];
    if (option === undefined) usage();
    const [key, value] = option;
    out[key] = typeof value === 'function' ? value(given) : given ?? value;
  }
  return out;
}

const unescape = (text) => text.replace(/\\(?:n|\\|x([0-9A-Fa-f]{2})|u([0-9A-Fa-f]{4}))/g, (all, x, u) => (all === '\\n' ? '\n' : all === '\\\\' ? '\\' : String.fromCharCode(parseInt(x ?? u, 16))));
/** What is wrong with the version of a log, if anything. */
function checkVersion(line) {
  const theirs = line.split(','), ours = process.versions.v8.split(/[.-]/);
  if (theirs[0] !== 'v8-version' || (theirs.length !== 6 && theirs.length !== 7)) return 'Unable to read v8-version from log file.';
  for (let i = 0; i < 3; i++) if (theirs[i + 1] !== ours[i]) return 'Testing v8 version different from logging version';
}
function readLog(file) {
  let text;
  try { text = require('fs').readFileSync(file, 'utf8'); } catch (err) {
    console.error(`Cannot access log file: ${file}`);
    console.error('Please provide a valid isolate file as the final argument.');
    throw err;
  }
  const lines = text.split('\n'), rest = lines.pop();
  const message = checkVersion(lines[0] ?? rest);
  if (message) print(message);
  if (rest !== '') process.emitWarning(`Profile file ${file} is broken`, { code: 'BROKEN_PROFILE_FILE', detail: `${JSON.stringify(rest)} at the file end is broken` });
  return lines;
}

/** Code by address: what was last put at a place counts. */
class CodeMap {
  pages = new Map();
  libraries = [];
  #page(address) { return Math.floor(address / 0x1000); }
  add(entry) {
    for (let p = this.#page(entry.start); p <= this.#page(entry.start + Math.max(entry.size, 1) - 1); p++) {
      const list = this.pages.get(p);
      if (list === undefined) this.pages.set(p, [entry]); else list.push(entry);
    }
  }
  find(address) {
    const inside = (e) => address >= e.start && address < e.start + e.size;
    return this.pages.get(this.#page(address))?.findLast((e) => !e.gone && inside(e)) ?? this.libraries.find(inside);
  }
}
const states = { '': 'Builtin', '~': 'Ignition', '^': 'Sparkplug', '+': 'Maglev', '*': 'Turbofan' };
function load(lines) {
  const codes = [], functions = [], ticks = [], scripts = [], map = new CodeMap(), byInfo = new Map();
  const add = (entry) => { entry.id = codes.push(entry) - 1; return entry; };
  for (const line of lines) {
    const f = line.split(',').map(unescape);
    switch (f[0]) {
      case 'shared-library': map.libraries.push(add({ name: f[1], type: 'SHARED_LIB', start: Number(f[2]), size: Number(f[3]) - Number(f[2]) })); break;
      case 'code-creation': {
        const [, type, kind, time, start, size, name, info, state] = f;
        const entry = add({ name, type, kind: Number(kind), tm: Number(time), start: Number(start), size: Number(size), state: info === undefined ? undefined : state?.[0] ?? '' });
        if (info !== undefined) {
          let own = byInfo.get(info);
          if (own === undefined || functions[own].name !== name) { own = functions.push({ name, codes: [] }) - 1; byInfo.set(info, own); }
          functions[own].codes.push(entry.id);
          entry.func = own;
        }
        map.add(entry);
        break;
      }
      case 'code-move': { const e = map.find(Number(f[1])); if (e) { e.gone = true; map.add({ ...e, gone: false, start: Number(f[2]) }); } break; }
      case 'code-delete': { const e = map.find(Number(f[1])); if (e) e.gone = true; break; }
      case 'script-source': scripts[f[1]] = { scriptId: Number(f[1]), url: f[2], source: f[3] }; break;
      case 'tick': {
        const pc = Number(f[1]), stack = [Number(f[3]) !== 0 ? Number(f[4]) : pc];
        let last = pc;
        for (const at of f.slice(6)) { last = at[0] === '+' || at[0] === '-' ? last + Number(at.slice(1)) * (at[0] === '-' ? -1 : 1) : Number(at); if (!Number.isNaN(last)) stack.push(last); }
        ticks.push({ time: Number(f[2]), state: Number(f[5]), stack: stack.map((address) => ({ address, code: map.find(address) })) });
        break;
      }
    }
  }
  return { codes, functions, ticks, scripts };
}

/** For V8's web tool: each frame as the number of its code and the offset in that. */
function writeJson({ codes, functions, ticks, scripts }) {
  const out = {
    code: codes.map(({ name, type, tm, kind, func, state }) => (type === 'SHARED_LIB' ? { name, type } : { name, timestamp: tm, type: func === undefined ? type : 'JS', kind: func === undefined ? kind : states[state], func, tm })),
    functions, ticks: ticks.map(({ time, state, stack }) => ({ tm: time, vm: state, s: stack.flatMap(({ address, code }) => (code === undefined ? [-1, address] : [code.id, address - code.start])) })), scripts,
  };
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
}

function report(log, set) {
  const total = { all: 0, unknown: 0, excluded: 0, collector: 0 }, flat = new Map(), root = { total: 0, callers: new Map() };
  const [low, high] = String(set.range).split(',').map((x, i) => (x === 'auto' || x === '' || x === undefined ? (i === 0 ? -Infinity : Infinity) : Number(x)));
  const map = set.sourceMap === null ? undefined : new (require('module').SourceMap)(JSON.parse(require('fs').readFileSync(set.sourceMap, 'utf8')));
  const named = (name) => {
    const place = map && /:(\d+):(\d+)$/.exec(name);
    if (!place) return name;
    const entry = map.findEntry(place[1] - 1, place[2] - 1);
    return entry.originalSource === undefined ? name : `${entry.originalSource}:${entry.originalLine + 1}:${entry.originalColumn + 1} -> ${name}`;
  };
  const label = (code) => (code.type === 'SHARED_LIB' ? code.name : `${code.type}: ${code.state ?? ''}${code.name}`);
  for (const tick of log.ticks) {
    if (tick.time < low || tick.time > high) continue;
    total.all++;
    if (tick.state === GC) total.collector++;
    if (set.excluded !== undefined ? tick.state === set.excluded : set.state !== undefined && tick.state !== set.state) { total.excluded++; continue; }
    if (tick.stack[0].code === undefined) total.unknown++;
    const names = [];
    for (const [i, { code }] of tick.stack.entries()) if (code !== undefined || i === 0) names.push(code === undefined ? 'UNKNOWN' : label(code));
    if (names[0] === 'UNKNOWN' && set.ignoreUnknown) continue;
    const own = flat.get(names[0]) ?? { ticks: 0, code: tick.stack[0].code };
    own.ticks++;
    flat.set(names[0], own);
    root.total++;
    let at = root;
    for (const name of names) {
      let next = at.callers.get(name);
      if (next === undefined) at.callers.set(name, next = { name, total: 0, callers: new Map() });
      next.total++;
      at = next;
    }
  }
  print(`Statistical profiling result from ${set.file}, (${total.all} ticks, ${total.unknown} unaccounted, ${total.excluded} excluded).`);
  if (total.all === 0) return;
  const all = total.all - (set.ignoreUnknown ? total.unknown : 0), rows = [...flat].sort(([a, x], [b, y]) => y.ticks - x.ticks || (b < a ? -1 : 1));
  const percent = (n, of) => `${(of === 0 ? 0 : n * 100 / of).toFixed(1).padStart(5)}%`;
  const row = (name, ticks, of, outside) => print(`  ${String(ticks).padStart(5)}  ${percent(ticks, of)}  ${outside === null ? '      ' : percent(ticks, outside)}  ${name}`);
  const ofKind = (kind) => rows.filter(([, { code }]) => (code === undefined ? 'none' : code.type === 'SHARED_LIB' ? 'library' : code.type === 'CPP' ? 'native' : 'script') === kind);
  const sum = (list) => list.reduce((n, [, { ticks }]) => n + ticks, 0);
  const library = sum(ofKind('library')), outside = all - library;
  const section = (title, kind, share) => {
    const list = ofKind(kind);
    if (!set.summary) { print(`\n [${title}]:\n   ticks  total  nonlib   name`); for (const [name, { ticks }] of list) row(named(name), ticks, all, share); }
    return sum(list);
  };
  section('Shared libraries', 'library', null);
  const script = section('JavaScript', 'script', outside), native = section('C++', 'native', outside);
  print('\n [Summary]:\n   ticks  total  nonlib   name');
  row('JavaScript', script, all, outside);
  row('C++', native, all, outside);
  row('GC', total.collector, all, outside);
  row('Shared libraries', library, all, null);
  if (!set.ignoreUnknown && total.unknown > 0) row('Unaccounted', total.unknown, all, null);
  if (set.summary) return;
  const entries = new Map(); // functions outside of JavaScript that it calls
  for (const { stack: [{ code }, caller] } of log.ticks) if (code?.type === 'CPP' && caller?.code !== undefined) entries.set(code.name, (entries.get(code.name) ?? 0) + 1);
  print('\n [C++ entry points]:\n   ticks    cpp   total   name');
  const entered = [...entries.values()].reduce((a, b) => a + b, 0);
  for (const [name, ticks] of [...entries].sort((a, b) => b[1] - a[1])) row(name, ticks, entered, all);
  print(`\n [Bottom up (heavy) profile]:
  Note: percentage shows a share of a particular caller in the total
  amount of its parent calls.
  Callers occupying less than ${kCutoff.toFixed(1)}% are not shown.

   ticks parent  name`);
  const heavy = (node, indent) => {
    for (const caller of [...node.callers.values()].sort((a, b) => b.total - a.total || (b.name < a.name ? -1 : 1))) {
      if (caller.total * 100 / node.total < kCutoff) continue;
      print(`  ${String(caller.total).padStart(5)}  ${percent(caller.total, node.total)}  ${' '.repeat(indent)}${named(caller.name)}`);
      if (indent < 2 * set.depth) heavy(caller, indent + 2);
      if (indent === 0) print('');
    }
  };
  heavy(root, 0);
}

module.exports = () => {
  const set = settings(process.argv.slice(1)), log = load(readLog(set.file));
  if (set.json) writeJson(log); else report(log, set);
};
