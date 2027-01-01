#!/usr/bin/env node
// Reads the finished machine code of the JIT and looks whether somebody counts on a register that is lost: runs programs (tests/smoke, if no others are named), takes the code that was made for them
// out of the memory of the process, disassembles it, works out which registers each piece of shared code changes, and follows from each call of it what is read afterwards. What is changed and read
// without being a result (RESULTS) is told, with the instruction of the program, the shared code and its place in src/. Needs `objdump` (binutils), on x86-64.
//
//   node tools/codecheck.mjs [NAME or FILE.js...] [--bin PATH] [--jobs N] [--jit MODES] [--changes]
//
// First it looks whether it still sees anything: saving a register is taken out of some shared code, which has to be told. --changes prints what each piece of shared code changes.
// It does not see what the compiler itself writes over, as by `take`: that is for BODE_JIT=greedy,spoil.
import { spawn, spawnSync, fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..'), SMOKE = path.join(ROOT, 'tests/smoke'), SRC = path.join(ROOT, 'src');

/** What shared code gives, besides rax: registers that its comment in src/ names as results, or flags. A call of anything else gives rax. */
const RESULTS = {
  'alloc': 'rbx rbp', 'bytes': 'rdx', 'list': 'rdx', 'list of values': 'rdx', 'new text': 'rdi', 'starts': 'rdi rsi', 'big values': 'flags rcx rdx', 'big order': 'flags', 'post a job': 'rsi', 'make a promise': 'rbx', 'number': 'xmm0',
  'same': 'flags', 'order': 'flags', 'no then': 'flags', 'make any': 'rbx rbp rsi', 'make like': 'rbx rbp rsi', 'make from': 'rbx rbp rsi', 'index of a text': 'rcx', 'name of a text': 'rcx', 'group': 'rcx',
  // (that returns where `after_wake` is, with the fixed registers as they were)
  'go on': 'r12 r13 r15',
};
/** What shared code reads on a way that is never taken from any call: a key that is no text at first and then is one. */
const NEVER_READ = [[/^(set|set key|set text|set index|map .*|set add|fill a .*)$/, 'r8 r9 r10']];
/** Where saving a register is taken out to see whether that is told, and which. */
const BROKEN = [['grow', 'rsi'], ['grow', 'r8'], ['list', 'rbp'], ['same', 'rdi'], ['digits', 'rsi']];
/** So much code of a program is looked at, in bytes: more does not fit into the memory of this one. What is left out is told. */
const MOST = 4 << 20;
const PROOF = path.join(SMOKE, 'kinds_of_values.js');

const o = { bin: path.join(ROOT, 'bode'), jobs: Math.min(4, os.cpus().length), jit: 'heat:50', changes: false, timeout: 120000 }, names = [];
for (let a = process.argv.slice(2), i = 0; i < a.length; i++) {
  if (a[i] === '--bin') o.bin = path.resolve(a[++i]);
  else if (a[i] === '--jobs') o.jobs = Number(a[++i]);
  else if (a[i] === '--jit') o.jit = a[++i];
  else if (a[i] === '--changes') o.changes = true;
  else names.push(a[i]);
}

// ---------------------------------------------------------------- registers: a bit each

const GENERAL = 'rax rcx rdx rbx rsp rbp rsi rdi r8 r9 r10 r11 r12 r13 r14 r15'.split(' ');
const NAMES = [...GENERAL.map((r) => (r === 'rsp' ? 'flags' : r)), ...Array.from({ length: 16 }, (_, i) => `xmm${i}`)];
const number = new Map(); // of each way to write it
GENERAL.forEach((r, i) => {
  number.set(r, i);
  if (i >= 8) for (const s of 'dwb') number.set(r + s, i);
  else { number.set(`e${r.slice(1)}`, i); number.set(r.slice(1), i); number.set(i < 4 ? `${r[1]}l` : `${r.slice(1)}l`, i); }
});
for (let i = 0; i < 16; i++) for (const s of 'xyz') number.set(`${s}mm${i}`, 16 + i);
const RSP = 4, FLAGS = 1 << 4, RAX = 1, ALL = -1;
const bits = (text) => text.split(' ').filter(Boolean).reduce((m, r) => m | (1 << NAMES.indexOf(r)), 0);
const listed = (m) => NAMES.filter((_, i) => m & (1 << i));
/** What a function in C may change, machine code of a pattern, and a function of the program. */
const IN_C = bits('rax rcx rdx rsi rdi r8 r9 r10 r11') | FLAGS | 0xFFFF0000;
const IN_PATTERN = bits('rax rdx r8 r9 r10 r11') | FLAGS | 0xFF0000;
const IN_PROGRAM = ~bits('r12 r13 r14 r15');

// ---------------------------------------------------------------- what an instruction reads and writes

const ONLY_WRITES = /^(v?mov\w*|lea|cvt\w+|pshuf[dhl]w?|lzcnt|tzcnt|bsf|bsr|popcnt|sqrt\w+|round\w+|pmovmskb|rorx|pextr\w|pabs\w)$/;
const COMPARES = /^(cmp|test|u?comis[sd]|bt|ptest)$/;
const SETS_FLAGS = /^(add|sub|and|or|xor|imul|shl|shr|sar|rol|ror|neg|inc|dec|adc|sbb|bts|btr|btc|shld|shrd|andn|bzhi|blsr|blsi|blsmsk|lzcnt|tzcnt|popcnt|bsf|bsr|xadd|cmpxchg|adcx|adox)$/;
const NOTHING = /^(nop\w*|ret|leave|ud2|int3|hlt|iretq|pushfq?|popfq?|pause|[lsm]fence|\(bad\))$/;

/** The operands as texts. */
function operands(text) {
  const all = [];
  let deep = 0, from = 0;
  for (let i = 0; i <= text.length; i++) {
    if (text[i] === '[') deep++;
    else if (text[i] === ']') deep--;
    else if (i === text.length || (text[i] === ',' && deep === 0)) { all.push(text.slice(from, i).trim()); from = i + 1; }
  }
  return all;
}
const inside = (text) => { let m = 0; for (const w of text.match(/[a-z]+\d*[dwb]?/g) ?? []) { const n = number.get(w); if (n !== undefined && n !== RSP) m |= 1 << n; } return m; };
const one = (text) => { const n = number.get(text); return n === undefined || n === RSP ? 0 : 1 << n; };
const known = new Map();
/** `{ op, reads, writes, ops, to }`, `to` the offset that it jumps to or calls, if it says so itself. */
function decode(text) {
  const jump = /^(j\w+|call) +0x([0-9a-f]+)$/.exec(text);
  if (jump) { const conditional = jump[1] !== 'jmp' && jump[1] !== 'call'; return { op: jump[1], reads: conditional ? FLAGS : 0, writes: 0, ops: [], to: jump[2].length > 9 ? -1 : parseInt(jump[2], 16) }; }
  let d = known.get(text);
  if (!d) { if (known.size > 200000) known.clear(); known.set(text, d = read(text)); }
  return d;
}
function read(text) {
  let [, prefix, op, rest] = /^((?:(?:rex(?:\.\w+)?|lock|repn?z?|data16|[cdefgs]s|notrack|bnd) )*)(\S+) *(.*)$/.exec(`${text} `);
  const ops = rest.trim() === '' ? [] : operands(rest.trim()), is = (reads, writes) => ({ op, reads, writes, ops, to: undefined });
  if (/\brep/.test(prefix) && /^(movs|stos|scas|cmps)/.test(op) && ops.every((x) => x.includes('['))) return is(bits('rcx rdi rsi'), bits('rcx rdi rsi'));
  if (/^stos|^scas/.test(op)) return is(bits('rax rcx rdi'), bits('rcx rdi') | FLAGS);
  if (NOTHING.test(op)) return is(0, 0);
  const [to, ...from] = ops;
  if (op === 'push') return is(inside(to), 0);
  if (op === 'pop') return is(0, one(to));
  if (op === 'call' || op === 'jmp') return is(inside(to), 0);
  if (op === 'cqo' || op === 'cdq') return is(RAX, bits('rdx'));
  if (op === 'cdqe') return is(RAX, RAX);
  if (/^(mul|i?div)$/.test(op) || (op === 'imul' && ops.length === 1)) return is(inside(to) | RAX | (op.endsWith('div') ? bits('rdx') : 0), bits('rax rdx') | FLAGS);
  if (op.startsWith('set')) return is(FLAGS | (one(to) ? 0 : inside(to)), one(to));
  if (ops.length === 0) return is(0, 0);
  const others = from.reduce((m, x) => m | inside(x), 0), target = one(to), flags = SETS_FLAGS.test(op) ? FLAGS : 0;
  if (op.startsWith('cmov')) return is(FLAGS | others | target, target);
  if (COMPARES.test(op)) return is(others | inside(to), FLAGS);
  if (op === 'xchg' || op === 'xadd' || op === 'cmpxchg') return is(others | inside(to) | (op === 'cmpxchg' ? RAX : 0), target | one(from[0]) | flags | (op === 'cmpxchg' ? RAX : 0));
  if (/^(xor|sub|pxor|xorp[sd]|pcmpeq[bdw])$/.test(op) && ops.length === 2 && to === from[0]) return is(0, target | flags);
  if (!target) return is(others | inside(to), flags);
  // (those with three operands write the first one only)
  const three = ops.length === 3 && (/^(imul|shlx|shrx|sarx|andn|bzhi|pdep|pext|bextr)$/.test(op) || op[0] === 'v');
  return is(others | (ONLY_WRITES.test(op) || three ? 0 : target) | (/^(adc|sbb|adcx|adox)$/.test(op) ? FLAGS : 0), target | flags);
}

// ---------------------------------------------------------------- the code of a program

const LOADED = path.join(os.tmpdir(), `codecheck-${process.pid}`);
/** Loaded before the program: writes what is in executable memory to files when that ends. */
const TAKES = `'use strict'; const fs = require('fs'), { openSync, readSync, writeFileSync, writeSync, readFileSync } = fs, worker = !require('worker_threads').isMainThread, to = process.env.CODECHECK_TO;
if (!worker) process.on('exit', () => {
  const fd = openSync('/proc/self/mem', 'r'), lines = readFileSync('/proc/self/maps', 'latin1').split('\\n');
  let k = 0;
  writeSync(2, '\\njit: that is all\\n');
  for (const line of lines) {
    const m = /^([0-9a-f]+)-([0-9a-f]+) r-x[sp] \\S+ \\S+ \\S+ *(.*)$/.exec(line);
    if (!m || (m[3] !== '' && !/memfd/.test(m[3]))) continue;
    const from = parseInt(m[1], 16), bytes = Buffer.alloc(Math.min(parseInt(m[2], 16) - from, 64 << 20));
    let got = 0, end = bytes.length;
    try { while (got < end) { const n = readSync(fd, bytes, got, Math.min(1 << 20, end - got), from + got); if (n === 0) break; got += n; } } catch { continue; }
    while (got > 0 && bytes[got - 1] === 0) got--;
    got = Math.min(got + 16, end);
    writeFileSync(to + '.' + k++, Buffer.concat([Buffer.from(m[1].padEnd(16)), bytes.subarray(0, got)]));
  }
});`;

/** Runs `file` and gives `{ code, base, shared: Map(offset -> name), pieces, protos }`, or why there is none. */
async function codeOf(file) {
  fs.mkdirSync(LOADED, { recursive: true });
  const out = path.join(LOADED, 'code'), script = path.join(LOADED, 'take.cjs');
  if (!fs.existsSync(script)) fs.writeFileSync(script, TAKES);
  for (const f of fs.readdirSync(LOADED)) if (f.startsWith('code.')) fs.rmSync(path.join(LOADED, f));
  const text = await new Promise((resolve) => {
    const child = spawn(o.bin, ['-r', script, file], { cwd: ROOT, env: { ...process.env, BODE_JIT: `ops,${o.jit}`, CODECHECK_TO: out }, stdio: ['ignore', 'ignore', 'pipe'], detached: true });
    const parts = [], stop = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, timer = setTimeout(stop, o.timeout);
    child.stderr.on('data', (d) => parts.push(d));
    child.on('error', () => resolve(''));
    child.on('close', () => { clearTimeout(timer); stop(); resolve(Buffer.concat(parts).toString('latin1')); });
  });
  const first = /^jit: shared (\d+) /m.exec(text);
  if (!first) return 'says nothing about its code';
  for (const f of fs.readdirSync(LOADED)) {
    if (!f.startsWith('code.')) continue;
    const all = fs.readFileSync(path.join(LOADED, f)), base = parseInt(all.subarray(0, 16).toString(), 16), code = all.subarray(16), at = Number(first[1]) - base;
    if (at >= 0 && at < code.length) return understand(text, code, base);
  }
  return 'left no code';
}
function understand(text, code, base) {
  const shared = new Map(), pieces = [], protos = new Map();
  let piece, end = code.length;
  // (code that is made while this is read does not count)
  for (const line of text.split('\njit: that is all\n')[0].split('\n')) {
    let m;
    if ((m = /^jit: op (\d+) #(\d+) (\d+) \d+ \d+ (\w+)/.exec(line))) piece?.ops.push({ at: Number(m[1]) - base, proto: m[2], pos: Number(m[3]), op: m[4] });
    else if ((m = /^jit: code (\d+) (\d+) #(\d+) (.*)/.exec(line))) {
      const at = Number(m[1]) - base;
      if (at >= 0) end = Math.min(end, at);
      // (what was written here before is gone)
      while (pieces.length > 0 && pieces.at(-1).at + pieces.at(-1).size > at) pieces.pop();
      piece = at >= 0 && at < code.length ? { at, size: Number(m[2]), what: m[4].replace(/^\d.*/, 'a function'), ops: [] } : undefined;
      if (piece) pieces.push(piece);
    } else if ((m = /^jit: shared (\d+) (.*)/.exec(line))) { const at = Number(m[1]) - base; if (at > 0 && at < code.length && !shared.has(at)) shared.set(at, m[2]); }
    else if ((m = /^jit: (.*)#(\d+) at \d+ of \d+ from (\d+) in (.*)/.exec(line))) protos.set(m[2], { name: m[1] || 'a function', from: Number(m[3]), file: m[4] });
  }
  const some = pieces.filter((q) => q.at + q.size <= end + MOST);
  return { code: code.subarray(0, end + MOST), base, shared, pieces: some, protos, end, partly: some.length < pieces.length };
}

/** The instructions of `bytes` from `from` to `to`, as `[offset, text]`. */
function disassemble(bytes, from, to) {
  const file = path.join(LOADED, 'bytes');
  fs.writeFileSync(file, bytes.subarray(from, to));
  const r = spawnSync('objdump', ['-D', '-b', 'binary', '-m', 'i386:x86-64', '-M', 'intel', '--no-show-raw-insn', `--adjust-vma=${from}`, file], { encoding: 'latin1', maxBuffer: 1 << 30 });
  if (r.error) throw r.error;
  const all = [];
  for (const line of r.stdout.split('\n')) {
    const m = /^ *([0-9a-f]+):\t([^#<]*)/.exec(line);
    if (m) all.push([parseInt(m[1], 16), m[2].trim()]);
  }
  return all;
}

// ---------------------------------------------------------------- the shared code

/** Which registers each piece of shared code changes, and what is read at each place of it before it is written. `broken`: saving this register is left out of this piece. */
class Shared {
  constructor(p) {
    this.names = p.shared; this.end = p.end; this.starts = [...p.shared.keys()].sort((a, b) => a - b);
    this.code = new Map(); // offset -> { ...decode, next }
    this.read = new Map(); // the same of all that was disassembled
    this.changes = new Map();
    this.find(p, this.starts);
  }
  /** What `code` calls and has no name is looked at as well. */
  also(p, code) {
    const more = new Set();
    for (const d of code.values()) if (d.op === 'call' && d.to >= 0 && d.to < this.end && !this.changes.has(d.to)) more.add(d.to);
    if (more.size > 0) this.find(p, [...more]);
    return this;
  }
  /** The same, where the piece called `name` does not save `reg`. */
  without(name, reg) {
    const from = this.starts.find((x) => this.names.get(x) === name), to = this.starts.find((x) => x > from) ?? this.end, s = Object.assign(Object.create(Shared.prototype), this);
    s.code = new Map(this.code);
    for (const [x, d] of s.code) if (x >= from && x < to && (d.op === 'push' || d.op === 'pop') && d.ops[0] === reg) s.code.set(x, { ...d, op: 'nop', reads: 0, writes: 0, ops: [] });
    s.changes = new Map([...this.changes.keys()].map((x) => [x, 0]));
    return s.follow();
  }
  follow() {
    for (let again = true; again;) {
      again = false;
      for (const [at, old] of this.changes) { const c = this.look(at) | old; if (c !== old) { this.changes.set(at, c); again = true; } }
    }
    this.live = lives(this.code, this);
    return this;
  }
  /** Only what can be reached is code for certain: there are tables in between. */
  find(p, entries) {
    const at = (x) => {
      if (!this.read.has(x)) { // (the last ones may be cut off)
        const list = disassemble(p.code, x, Math.min(this.end, x + 6000)).filter(([y]) => y < x + 5980);
        for (let i = 0; i + 1 < list.length; i++) if (!this.read.has(list[i][0])) this.read.set(list[i][0], { ...decode(list[i][1]), text: list[i][1], next: list[i + 1][0] }); }
      return this.read.get(x);
    };
    const work = [...entries], called = new Set(entries);
    while (work.length > 0) {
      let x = work.pop(), before = '', last = '';
      while (!this.code.has(x) && x < this.end) {
        const d = at(x);
        if (!d) break;
        if (d.op === 'call') d.empty = this.names.get(d.to) === 'alloc' && zero.test(`${before} ${last}`);
        // (functions in C are constants in the code, that of patterns is asked for)
        if (d.op === 'call' && d.to === undefined) d.pattern = d.ops[0] === 'r10' || last.startsWith(`mov    ${d.ops[0]},QWORD PTR [r15+`);
        this.code.set(x, d);
        [before, last] = [last, d.text];
        if (d.to >= 0 && d.to < this.end) { work.push(d.to); if (d.op === 'call') called.add(d.to); }
        if (d.op === 'ret' || d.op === 'jmp' || d.op === 'iretq' || d.op === '(bad)') break;
        x = d.next;
      }
    }
    for (const x of called) if (this.code.has(x) && !this.changes.has(x)) this.changes.set(x, 0);
    this.follow();
  }
  name(at) { const from = this.starts.findLast((x) => x <= at); return from === undefined ? '?' : from === at ? this.names.get(at) : `${this.names.get(from)}+${(at - from).toString(16)}`; }
  /** What a call at `d` may change. (`alloc` with rdx = 0, for an object without properties, does nothing with rsi.) */
  lost(d) { return this.changed(d) & ~(d.empty ? bits('rsi') : 0); }
  changed(d) { return d.to !== undefined ? this.changes.get(d.to) ?? (d.to >= 0 && d.to < this.end ? IN_PROGRAM : d.to < 0 ? IN_C : IN_PROGRAM) : d.pattern ? IN_PATTERN : IN_C; }

  /** What the code from `start` on has changed where it returns. Follows values to the stack and back: a state has for each register, and each place of the stack, whose value of the beginning it is. */
  look(start) {
    const state = { regs: NAMES.map((_, i) => i), stack: [] }, seen = new Map(), work = [[start, state]];
    let changed = 0, returns = false;
    const depth = (v) => (typeof v === 'string' ? Number(v) : undefined); // (a copy of rsp: how deep the stack was)
    while (work.length > 0) {
      let [x, s] = work.pop();
      const before = seen.get(x);
      if (before) {
        const size = Math.min(s.stack.length, before.stack.length), same = (a, b) => a.map((v, i) => (v === b[i] ? v : null));
        const met = { regs: same(s.regs, before.regs), stack: same(s.stack.slice(0, size), before.stack) };
        if (size === before.stack.length && met.regs.every((v, i) => v === before.regs[i]) && met.stack.every((v, i) => v === before.stack[i])) continue;
        s = met;
      }
      seen.set(x, s);
      const d = this.code.get(x);
      if (!d || d.op === '(bad)') continue;
      let regs = s.regs.slice(), stack = s.stack;
      const [a, b] = d.ops, lose = (m) => { for (let i = 0; i < 32; i++) if (m & (1 << i)) regs[i] = null; };
      const place = (t) => { const m = /\[rsp(?:\+0x([0-9a-f]+))?\]$/.exec(t ?? ''); return m ? stack.length - 1 - parseInt(m[1] ?? '0', 16) / 8 : undefined; };
      const sized = (n) => (n <= stack.length ? stack.slice(0, Math.max(0, n)) : [...stack, ...Array(n - stack.length).fill(null)]);
      if (d.op === 'ret') { returns = true; for (let i = 0; i < 32; i++) if (regs[i] !== i) changed |= 1 << i; continue; }
      if (d.op === 'push') stack = [...stack, one(a) ? regs[number.get(a)] : null];
      else if (d.op === 'pop') { const v = stack.at(-1) ?? null; stack = stack.slice(0, -1); if (one(a)) regs[number.get(a)] = v; }
      else if (d.op === 'call') lose(this.lost(d));
      else if (d.op === 'jmp') { if (d.to !== undefined && this.code.has(d.to)) work.push([d.to, { regs, stack }]); continue; }
      else if (a === 'rsp') {
        const m = /\[(\w+)([-+])0x([0-9a-f]+)\]$/.exec(b ?? ''), n = (t) => Number(BigInt.asIntN(64, BigInt(t))) / 8;
        if ((d.op === 'sub' || d.op === 'add') && b.startsWith('0x')) stack = sized(stack.length + (d.op === 'sub' ? n(b) : -n(b)));
        else if (d.op === 'mov') { const v = depth(regs[number.get(b)]); if (v !== undefined) stack = sized(v); } else if (d.op === 'lea' && m) {
          const v = m[1] === 'rsp' ? stack.length : depth(regs[number.get(m[1])]);
          if (v !== undefined) stack = sized(v + (m[2] === '-' ? 1 : -1) * parseInt(m[3], 16) / 8);
        }
      } else if (d.op === 'mov' && b === 'rsp') regs[number.get(a)] = String(stack.length);
      else if (/^mov(ap[sd]|up[sd])?$/.test(d.op) && one(b) && (one(a) || place(a) !== undefined) && (d.op !== 'mov' || GENERAL.includes(b))) {
        const v = regs[number.get(b)], k = place(a);
        if (k === undefined) regs[number.get(a)] = v; else if (stack[k] !== undefined) { stack = stack.slice(); stack[k] = v; }
      } else if (/^mov(ap[sd]|up[sd])?$/.test(d.op) && one(a) && place(b) !== undefined && (d.op !== 'mov' || GENERAL.includes(a))) regs[number.get(a)] = stack[place(b)] ?? null;
      else lose(d.writes);
      if (d.to !== undefined && this.code.has(d.to) && d.op !== 'call') work.push([d.to, { regs, stack }]);
      work.push([d.next, { regs, stack }]);
    }
    // (one that goes on in a function of the program, which returns to whoever called)
    return returns ? changed : IN_PROGRAM;
  }
  /** Registers that are only put aside are not read by whoever does that: on the stack, or by exits whose code is not written yet (`lazy`), which keep all, whether there is something in them or not. */
  aside(x, d) { return d.op === 'push' || (/^mov/.test(d.op) && (/\[rsp/.test(d.ops[0] ?? '') || (/\[r15\+/.test(d.ops[0] ?? '') && /^lazy/.test(this.name(x))))) ? d.reads : 0; }
}

/** For each place what is read from there on before it is written. */
function lives(code, shared) {
  const live = new Map(), before = new Map(), order = [...code.keys()].sort((a, b) => b - a), on = new Map();
  for (const x of order) {
    const d = code.get(x), next = [];
    if (d.op !== 'jmp' && !/^(ret|iretq|ud2|int3|\(bad\))$/.test(d.op)) next.push(d.next);
    if (d.to !== undefined && d.op !== 'call') next.push(d.to);
    on.set(x, next);
    for (const y of next) { if (!before.has(y)) before.set(y, []); before.get(y).push(x); }
    if (d.op === 'call' && code.has(d.to)) { if (!before.has(d.to)) before.set(d.to, []); before.get(d.to).push(x); }
  }
  // what is put on the stack is read if it is read after it was taken from there again
  const again = new Map();
  if (code !== shared.code) for (const [x, d] of code) if (d.op === 'push' && d.reads) { const y = taken(code, x); if (y !== undefined) { again.set(x, y); if (!before.has(y)) before.set(y, []); before.get(y).push(x); } }
  const at = (x) => live.get(x) ?? (code === shared.code ? 0 : shared.live.get(x) ?? 0);
  const waiting = new Set(order), work = order.slice().reverse();
  while (work.length > 0) {
    const x = work.pop(), d = code.get(x);
    waiting.delete(x);
    let m = 0;
    for (const y of on.get(x)) m |= at(y);
    m = d.op === 'call' ? (m & ~shared.lost(d)) | d.reads | reads(d, at, shared) : again.has(x) ? (m & ~d.reads) | (at(again.get(x)) & d.reads) : (m & ~d.writes) | (code === shared.code ? d.reads & ~shared.aside(x, d) : d.reads);
    if (m === (live.get(x) ?? 0)) continue;
    live.set(x, m);
    for (const y of before.get(x) ?? []) if (!waiting.has(y)) { waiting.add(y); work.push(y); }
  }
  return live;
}
/** What follows the `pop` that takes back what the `push` at `x` has put on the stack, if that is the same register. */
function taken(code, x) {
  const { ops: [reg] } = code.get(x);
  for (let y = code.get(x).next, deep = 1, d; (d = code.get(y)) && y - x < 2000; y = d.next) {
    if (d.op === 'push') deep++;
    else if (d.op === 'pop' && --deep === 0) return d.ops[0] === reg ? d.next : undefined;
  }
  return undefined;
}
/** Before a call of `alloc`. */
const zero = /\bmov +edx,0x0\b/;
/** What the code that `d` calls reads. */
function reads(d, at, shared) {
  if (d.to === undefined || !shared.changes.has(d.to)) return 0;
  const name = shared.name(d.to);
  return at(d.to) & ~(d.empty ? bits('rsi') : 0) & ~NEVER_READ.reduce((m, [of, regs]) => (of.test(name) ? m | bits(regs) : m), 0);
}

// ---------------------------------------------------------------- calls

/** Every call in `code` after which something is read that it changed, and that is no result: `{ at, name, reg, by }`. */
function wrong(code, live, shared) {
  const found = [], at = (x) => live.get(x) ?? shared.live.get(x) ?? 0;
  let calls = 0;
  for (const [x, d] of code) {
    if (d.op !== 'call') continue;
    calls++;
    const name = d.to === undefined ? 'a function in C' : shared.changes.has(d.to) ? shared.name(d.to) : 'a function';
    const gives = RAX | (d.to === undefined ? 1 << 16 : bits(RESULTS[name] ?? ''));
    const bad = shared.lost(d) & at(d.next) & ~gives;
    for (let r = 0; r < 32; r++) if (bad & (1 << r)) found.push({ at: x, name, reg: NAMES[r], by: reader(code, shared, d.next, 1 << r, at) });
  }
  return { calls, found };
}
/** The next instruction from `x` on that reads `reg`. */
function reader(code, shared, x, reg, at) {
  const seen = new Set([x]), work = [x];
  for (const y of work) {
    const d = code.get(y) ?? shared.code.get(y);
    if (!d) continue;
    if ((d.reads & reg && !(d.op === 'push' && taken(code, y) !== undefined)) || (d.op === 'call' && reads(d, at, shared) & reg)) return { at: y, text: d.text };
    if (d.writes & reg || d.op === 'ret') continue;
    for (const z of [...(d.op === 'jmp' ? [] : [d.next]), ...(d.to !== undefined && d.op !== 'call' ? [d.to] : [])]) if (!seen.has(z) && at(z) & reg) { seen.add(z); work.push(z); }
  }
  return undefined;
}

/** The code made for functions of the program: what can be reached from the places where an instruction of the program begins, as jumps were written into it later that may end within an instruction. */
function made(p, shared) {
  const code = new Map(), listed = new Map(), { pieces } = p;
  if (pieces.length === 0) return code;
  // (what lies between the pieces is nothing, and would make the next one be read wrongly)
  const bytes = Buffer.alloc(p.code.length, 0x90);
  for (const q of pieces) p.code.copy(bytes, q.at, q.at, q.at + q.size);
  const list = (from, to) => { const all = disassemble(bytes, from, to); for (let i = 0; i + 1 < all.length; i++) if (!listed.has(all[i][0])) listed.set(all[i][0], { text: all[i][1], next: all[i + 1][0] }); };
  list(p.end, p.code.length);
  const pieceAt = (x) => { let a = 0, b = pieces.length; while (a < b) { const m = (a + b) >> 1; if (pieces[m].at <= x) a = m + 1; else b = m; } const q = pieces[a - 1]; return q && x < q.at + q.size ? q : undefined; };
  const work = pieces.flatMap((q) => [q.at, ...q.ops.map((op) => op.at)]), lost = new Set();
  while (work.length > 0) {
    let x = work.pop(), before = '', last = '';
    for (let q; !code.has(x) && (q = pieceAt(x));) {
      if (!listed.has(x)) list(x, Math.min(x + 400, p.code.length));
      const { text, next } = listed.get(x) ?? { text: '(bad)', next: x + 1 }, d = { ...decode(text), text, next };
      if (d.op === '(bad)' || d.op.startsWith('.')) { lost.add(q); break; }
      if (d.op === 'call') d.empty = shared.names.get(d.to) === 'alloc' && zero.test(`${before} ${last}`);
      code.set(x, d);
      if (d.to !== undefined && d.op !== 'call') work.push(d.to);
      if (d.op === 'ret' || d.op === 'jmp' || d.op === 'iretq') break;
      [before, last, x] = [last, text, next];
    }
  }
  for (const x of code.keys()) if (lost.has(pieceAt(x))) code.delete(x);
  p.broken = lost.size;
  return code;
}

// ---------------------------------------------------------------- what is told

/** Where in src/ the shared code of that name is made. */
function placeOf(name) {
  name = name.replace(/\+[0-9a-f]+$/, '');
  const files = fs.readdirSync(SRC).filter((f) => /^jit_.*\.blood$/.test(f)).map((f) => [f, fs.readFileSync(path.join(SRC, f), 'utf8').split('\n')]);
  const find = (text) => { for (const [f, lines] of files) { const i = lines.findIndex((l) => l.includes(text)); if (i >= 0) return `src/${f}:${i + 1}`; } return undefined; };
  const field = files.flatMap(([, lines]) => lines).map((l) => l.split(`("${name}", j.`)[1]).find(Boolean)?.split(')')[0];
  return find(`a.name("${name}")`) ?? (field && (find(`vm.jit.${field} = a.here()`) ?? find(`vm.jit.${field.split('[')[0]}[`) ?? find(`vm.jit.${field.split('[')[0]} = `))) ?? 'src/';
}
function told(p, f) {
  const piece = p.pieces.findLast((q) => q.at <= f.at), op = piece?.ops.findLast((q) => q.at <= f.at), fun = op && p.protos.get(op.proto);
  let where = piece ? `code for ${piece.what}` : 'shared code';
  if (op) {
    let line = `character ${op.pos}`;
    if (fun && fs.existsSync(fun.file)) line = `line ${fs.readFileSync(fun.file, 'utf8').slice(0, op.pos).split('\n').length}`;
    where = `${op.op}${fun ? ` in ${fun.name}, ${fun.file.startsWith(ROOT) ? path.relative(ROOT, fun.file) : fun.file}` : ` in #${op.proto}`}, ${line}`;
  }
  return `${where}: ${f.name} (${placeOf(f.name)}) changes ${f.reg}, and ${f.by ? `\`${f.by.text}\` reads it ${f.by.at - f.at} bytes after the call` : 'it is read later'}`;
}

/** The shared code is the same in each run, but for numbers in it that are addresses. */
let last;
function sharedOf(p) {
  const key = [...p.shared].map(([x, n]) => x + n).join();
  if (last?.key !== key || last.shared.end !== p.end) last = { key, shared: new Shared(p) };
  return last.shared;
}

async function part(files) {
  for (const file of files) {
    const p = await codeOf(file);
    if (typeof p === 'string') { process.send({ file, why: p }); continue; }
    const shared = sharedOf(p), code = made(p, shared), r = wrong(code, lives(code, shared.also(p, code)), shared);
    process.send({ file, calls: r.calls, broken: p.broken ?? 0, partly: p.partly, pieces: p.pieces.length, found: r.found.map((f) => `${told(p, f)}`) });
  }
  fs.rmSync(LOADED, { recursive: true, force: true });
}

async function main() {
  if (process.arch !== 'x64' || spawnSync('objdump', ['--version']).error) { console.error('needs objdump (binutils), and a processor of the kind x86-64'); process.exit(2); }
  const files = names.length > 0 ? names.map((n) => (fs.existsSync(n) ? path.resolve(n) : path.join(SMOKE, n.endsWith('.js') ? n : `${n}.js`)))
    : fs.readdirSync(SMOKE).filter((f) => f.endsWith('.js') && f !== 'basic.js').map((f) => path.join(SMOKE, f));
  let failed = false;
  const p = await codeOf(PROOF);
  if (typeof p === 'string') { console.error(`${o.bin}: ${p}`); process.exit(1); }
  const shared = sharedOf(p), code = made(p, shared);
  shared.also(p, code);
  if (o.changes) for (const [x, m] of [...shared.changes].sort((a, b) => a[0] - b[0])) console.log(`${shared.name(x)}: ${listed(m).join(' ')}; reads ${listed((shared.live.get(x) ?? 0) & IN_PROGRAM).join(' ')}`);
  for (const broken of BROKEN) {
    const s = shared.without(...broken), r = wrong(code, lives(code, s), s);
    if (!r.found.some((f) => f.reg === broken[1])) { failed = true; console.log(`NOT SEEN: ${broken[0]} without saving ${broken[1]}`); }
  }
  // the shared code among itself
  const own = wrong(shared.code, shared.live, shared);
  for (const f of own.found) { failed = true; console.log(`${shared.name(f.at)} (${placeOf(shared.name(f.at))}): ${f.name} changes ${f.reg}, and \`${f.by?.text}\` reads it`); }
  fs.rmSync(LOADED, { recursive: true, force: true });
  const none = [];
  let calls = own.calls, pieces = 0, broken = 0, partly = 0, next = 0;
  const told = new Map();
  await Promise.all(Array.from({ length: Math.min(o.jobs, files.length) }, (_, k) => new Promise((resolve) => {
    const child = fork(import.meta.filename, process.argv.slice(2), { env: { ...process.env, CODECHECK_PART: '1' } });
    child.send(files.filter((_, i) => i % o.jobs === k));
    child.on('message', (r) => {
      next++;
      if (r.why) { none.push(`${path.basename(r.file)} ${r.why}`); return; }
      calls += r.calls; pieces += r.pieces; broken += r.broken; if (r.partly) partly++;
      for (const f of r.found) { failed = true; if (!told.has(f)) { told.set(f, 1); if (told.size <= 100) console.log(`${path.basename(r.file)}: ${f}`); } }
    });
    child.on('exit', (code) => { if (code !== 0) { failed = true; console.log(`a part ended with ${code}`); } resolve(); });
  })));
  if (next < files.length) { failed = true; console.log(`${files.length - next} programs were not looked at`); }
  // (a few end without a word, or stop their process themselves)
  if (none.length * 20 > files.length + 20) { failed = true; }
  console.log(`${next - none.length} programs${partly > 0 ? ` (${partly} only in part, as they have more than ${MOST >> 20} MB of code)` : ''}, ${pieces} pieces of code, ${calls} calls, ${told.size + own.found.length} wrong${broken > 0 ? `; ${broken} pieces could not be read` : ''}${none.length > 0 ? `; without code: ${none.join(', ')}` : ''}`);
  if (failed) process.exitCode = 1;
}
if (process.env.CODECHECK_PART) process.once('message', (files) => part(files).then(() => process.exit(0))); else await main();
