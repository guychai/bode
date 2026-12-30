#!/usr/bin/env node
// Tries what bode works around in Blood against the Blood of mise.toml, or another one: is it still needed? About a minute.
//
//   node tools/bloodtest.mjs [--blood PATH] [NAME...]
//
// tests/blood has the programs. The snippets here are what "Blood details that are easy to get wrong" in docs/ARCHITECTURE.md warns of.
// A line that begins with `!` is news: Blood does not do any more what bode expects of it. Then look at the place that is named.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..'), args = process.argv.slice(2);
const at = args.indexOf('--blood'), blood = at < 0 ? 'blood' : path.resolve(args.splice(at, 2)[1]);
const wanted = (name) => args.length === 0 || args.includes(name);
const work = fs.mkdtempSync(path.join(process.env.BLOODTEST_DIR ?? os.tmpdir(), 'bloodtest-'));
let news = 0;
const tell = (name, expected, found) => { if (!expected) news++; console.log(`${expected ? ' ' : '!'} ${name}: ${found}`); };
const run = (cmd, argv, cwd) => { const r = spawnSync(cmd, argv, { cwd, encoding: 'utf8', timeout: 300_000 }); if (r.error) throw r.error; return { code: r.status, out: r.stdout + r.stderr }; };

console.log(run(blood, ['--version']).out.trim());

// ---- what the programs say: whether it is as bode expects, for each of their lines
const fast = (a, b, times) => +a * times < +b;
const PROGRAMS = {
  triangle: (r) => [r.right === 'true', 'loops over pairs whose first index goes on in the next round are right; 0.0.21 and 0.0.22 had them wrong'],
  static_clone: (r) => [r.clone_shares === 'true' && r.append_copy_shares === 'false', 'the clone of a vector without a capacity shares its memory: Vm.elems_copy, tools/lint_src.mjs'],
  growth: (r) => [fast(r.plain_us, r.aligned_us, 8), 'a large vector of items at lines of cache is copied when it grows: Vm.grow_table'],
  pointers: (r) => [!fast(r.slice_us, r.pointer_us, 1.5), 'accesses by address are part of the code around them: wasm_loop.blood'],
  stores: (r) => [!fast(r.bytes_us, r.std_us, 1.5), 'std.bytes.store_u64_le_slice is one store: wasm_loop.blood'],
  folding: (r) => [r.hidden === 'true', 'black_box() has a constant read from the program as it is now: sea_fuse'],
  vectors: (r) => [r.same === 'true' && fast(r.fixed_us, r.any_length_us, 1.2), 'loops over arrays of a fixed length are faster: base64_digits'],
  early_drop: (r) => [r.without === 'true' && r.with_defer === 'false', 'a vector is dropped after its last use, not at the end of the block: `defer keep(v)`'],
  popping: (r) => [!fast(r.handed_index_us, r.handed_us, 2), 'try_pop() is quick where the vector is lent to who gets the value: Vm.jit_mark; 0.0.25 took 17 times as long'],
  halves: (r) => [fast(r.parts_us, r.whole_us, 1.15), 'a value that was just written in two parts is slow to read as one (issue 3179 of Blood): Value.in_parts'],
  own_symbols: (r) => [r.found === 'false', 'a loaded library does not see the functions of the program: napi_shim.blood'],
};
const names = Object.keys(PROGRAMS);
if (names.some(wanted)) {
  const bin = path.join(work, 'probes');
  const built = run(blood, ['build', '-o', bin], path.join(ROOT, 'tests/blood'));
  if (built.code !== 0) tell('programs', false, `do not build\n${built.out}`);
  else {
    // as a program that --build-sea makes: a byte of a constant is another one in the file
    const bytes = fs.readFileSync(bin), mark = Buffer.from('BLOOD_PROBE_FUSE_b7c1d94ce2abb467e6b072b8:0'), place = bytes.indexOf(mark); // (a text of up to 23 bytes would not be in a place of its own)
    if (place < 0 || bytes.indexOf(mark, place + 1) >= 0) tell('folding', false, 'the constant is not in the file exactly once');
    else { bytes[place + mark.length - 1] = 49; fs.writeFileSync(bin, bytes); }
    const said = new Map(run(bin, []).out.trim().split('\n').map((line) => [line.split(' ')[0], line]));
    for (const name of names.filter(wanted)) {
      const line = said.get(name);
      if (!line) { tell(name, false, 'said nothing'); continue; }
      const [expected, why] = PROGRAMS[name](Object.fromEntries(line.split(' ').slice(1).map((s) => s.split('='))));
      tell(name, expected, `${line.slice(name.length + 1)}  (${why})`);
    }
  }
}

// ---- what is refused, or taken: [name, source, what the refusal says; null if it is taken]
const SNIPPETS = [
  ['comment', 'pub fn f() -> u64 { /* no */ 1 }', /syntax_error|\/\*/],
  ['test_name', 'pub fn f() -> u64 { let test: u64 = 1; test }', /syntax_error/],
  ['mut_at_call', 'fn g(mut v: Vec<u64>) { v.push(1) }\npub fn f() -> u64 { let v: Vec<u64> = []; g(v); v.len() }', /mut/],
  ['tail_without_mark', 'fn g() -> u64 fails { std.NotFound } { 1 }\npub fn f() -> u64 fails { std.NotFound } { g() }', /\?/],
  ['pop_fails', 'pub fn f() -> u64 { let v: Vec<u64> = [1]; v.pop() }', /NotFound/],
  ['if_let', 'pub fn f(o: Option<u64>) -> u64 { if let .Some(x) = o { x } else { 0 } }', /./],
  ['bare_variant', 'enum E { A, B }\npub fn f(b: bool) -> bool { let e = if b { .A } else { .B }; e is .A }', /./],
  ['float_literal', 'pub fn f() -> bool { let x = 1e21; x > 0.0 }', /untyped_literal/],
  ['one_in_if', 'pub fn f(b: bool) -> u8 { let a = [if b { 1 } else { 0 }]; a[0] }', /./],
  ['view_escapes', 'pub fn f() -> [u8] { let v: Vec<u8> = [1]; v.view_of() }', /view_escapes/],
  ['no_as', 'pub fn f(x: u32) -> u64 { x as u64 }', /./],
  ['closure_brackets', 'fn g(h: |u64, u64| -> u64) -> u64 { h(1, 2) }\npub fn f() -> u64 { g((a, b) => a + b) }', /./],
  ['unsafe_provided', 'fn g() needs { std.Unsafe } { }\npub fn f() { provide { std.Unsafe } { g() } }', /./],
];
const check = (name, source) => new Promise((done) => {
  const dir = path.join(work, name);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.blood'), 'Package { name: "snippet", version: "0.0.1", src: "src" }\n');
  fs.writeFileSync(path.join(dir, 'src/lib.blood'), `namespace snippet\n\n${source}\n`);
  const p = spawn(blood, ['check'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => done({ code, out }));
});
const left = SNIPPETS.filter(([name]) => wanted(name));
await Promise.all([0, 1].map(async () => {
  for (let s; (s = left.shift());) {
    const [name, source, refusal] = s, r = await check(name, source);
    const why = r.out.split('\n').find((l) => l.includes('rejected')) ?? r.out.trim().split('\n')[0];
    tell(name, refusal ? r.code !== 0 && refusal.test(r.out) : r.code === 0, r.code === 0 ? 'taken' : why.slice(0, 200));
  }
}));

// ---- a source file of 10 MB, as the library in one piece would be; 0.0.22 took no more than about 8
if (wanted('large_file')) {
  let source = '';
  for (let i = 0; i < 100; i++) source += `pub const T${i}: str = "${'abcdefgh '.repeat(11_650)}"\n`;
  const t = Date.now(), r = await check('large_file', `${source}pub fn f() -> u64 { T0.len() + T99.len() }`);
  tell('large_file', r.code === 0, r.code === 0 ? `${(source.length / 1e6).toFixed(1)} MB are taken, in ${Date.now() - t} ms` : r.out.trim().split('\n').at(-1).slice(0, 200));
}

fs.rmSync(work, { recursive: true });
console.log(news ? `${news} are not as bode expects` : 'all is as bode expects');
process.exitCode = news ? 1 : 0;
