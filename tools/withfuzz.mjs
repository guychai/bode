#!/usr/bin/env node
// Random programs with names inside of `with`, as templates have them, against Node: objects that get and lose names, prototypes, getters, functions, `Symbol.unscopables`, proxies, scopes in scopes.
//   node tools/withfuzz.mjs [--count N] [--seed N] [--bin PATH] [--show N]
// Each program runs in Node, and in bode as it is, with BODE_JIT=check and with BODE_JIT=always,check. --show prints program N of the seed.
// Not in them, as V8 differs from the standard: how often a proxy is asked (once where it should be twice), and values that change where their own name is found.
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..'), args = process.argv.slice(2), EACH = 50;
const option = (name, or) => { const i = args.indexOf(name); return i < 0 ? or : args[i + 1]; };
const from = Number(option('--seed', 1)), all = Number(option('--count', 200)), bin = resolve(option('--bin', resolve(root, 'bode'))), show = option('--show'), part = args.includes('--part');

/** Runs or shows the programs of a seed; one line for each. */
function programs(seed, count) {
  const r = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; }, pick = (l) => l[r(l.length)];
  const N = ['alpha', 'beta', 'gamma', 'delta', 'length', 'x', 'k'];
  const lit = () => pick(['1', '2.5', "'s'", 'undefined', 'null', 'i', '[i]', '{ q: i }', 'true']);
  const obj = () => { const p = []; for (const n of N) if (r(3) === 0) p.push(pick([`${n}: ${lit()}`, `${n}: ${lit()}`, `${n}: ${lit()}`, `get ${n}() { return i & 3; }`, `${n}(z) { return this === undefined ? 1 : typeof this.alpha; }`]));
    if (r(9) === 0) p.push(`[Symbol.unscopables]: { ${pick(N)}: ${pick(['true', 'false', 'i & 1'])} }`);
    if (r(4) === 0) p.unshift(`__proto__: ${pick(['null', obj.base ?? 'null', '{ beta: 7 }', '[1, 2]'])}`);
    let o = `{ ${p.join(', ')} }`; if (r(14) === 0) o = `new Proxy(${o}, { has(t, n) { return ${pick(['n in t', 'n in t && n !== "beta"', 'typeof n === "string" && n in t'])}; } })`; if (r(25) === 0) o = pick(['[1, i]', "'text'", 'new Uint8Array(3)', '7']); return o; };
  const use = () => { const n = pick(N); return pick([n, n, n, `typeof ${n}`, `(typeof ${n} === 'function' ? ${n}(1) : ${n})`, `(${n} = ${lit()})`, `(${n} ?? 5)`, `String(${n})`, `(() => ${n})()`, `[0].map(function (p) { return ${n}; })[0]`]); };
  const stmt = (d) => { const k = r(12);
    if (k < 6) return `note(${use()});`; if (k === 6) return `if (${use()}) note(${use()}); else note(${use()});`; if (k === 7 && d < 3) return `for (let j = 0; j < 2; j++) { ${stmt(d + 1)} note(j); }`;
    if (k === 8 && d < 2) return `with (${pick(['b', 'c', 'a'])}) { ${stmt(d + 1)} ${stmt(d + 1)} }`; if (k === 9) return pick([`delete a.${pick(N)};`, `a.${pick(N)} = ${lit()};`, `delete b.${pick(N)};`, `Object.prototype.${pick(['beta', 'gamma'])} = 4;`]);
    if (k === 10) return `try { ${stmt(d + 1)} } catch (e) { note(e.name); }`; return `note(${use()} + '' + ${use()});`; };
  for (let q = 0; q < count; q++) {
    obj.base = 'base'; const decl = N.filter(() => r(2)).map((n) => `${n} = ${pick(['1', "'outer'", 'undefined', '() => 3'])}`), k = 2 + r(4);
    const body = `let h = 0; const base = { gamma: 6, delta() { return 2; } }; const note = (v) => { const s = typeof v === 'function' ? 'fn' : typeof v === 'object' && v !== null ? 'o' + Object.keys(v).length : String(v); for (let c = 0; c < s.length; c++) h = (Math.imul(h, 31) + s.charCodeAt(c)) | 0; h = (h * 7 + s.length) | 0; };
  ${decl.length ? 'let ' + decl.join(', ') + ';' : ''}
  const M = [${Array.from({ length: k }, () => `(i) => (${obj()})`).join(', ')}];
  function run(a, b, c, i) { with (a) { ${Array.from({ length: 2 + r(5) }, () => stmt(0)).join(' ')} } }
  const S = [${Array.from({ length: 3 }, () => obj().replace(/\bi\b/g, '3')).join(', ')}];
  for (let i = 0; i < 1500; i++) { try { if (i % 5) run(M[i % ${k}](i), M[(i >> 2) % ${k}](i), S[i % 3], i); else run(S[i % 3], S[(i + 1) % 3], M[0](i), i); } catch (e) { note(e.name); } delete Object.prototype.beta; delete Object.prototype.gamma; }
  return h;`;
    if (show !== undefined) { if (q === Number(show)) console.log(body); continue; }
    let out; try { out = new Function(body)(); } catch (e) { out = e.name + ' ' + e.message.slice(0, 40); }
    for (const n of N) if (n !== 'length') delete globalThis[n];
    console.log(`${q} ${out}`);
  }
}

const run = (file, seed, mode) => new Promise((done) => execFile(file, [import.meta.filename, '--part', '--seed', seed, '--count', EACH], { env: { ...process.env, BODE_JIT: mode }, timeout: 240000, maxBuffer: 1 << 24 },
  (error, out, err) => done(error ? `${out}${error.signal ?? error.code} ${err.slice(-300)}` : out)));
if (part || show !== undefined) programs(from, part ? all : Number(show) + 1); else {
  let bad = 0, n = 0;
  for (let seed = from; n < all; seed++, n += EACH) {
    const [want, ...got] = await Promise.all([run(process.execPath, seed, ''), ...['', 'check', 'always,check'].map((m) => run(bin, seed, m))]);
    got.forEach((text, i) => {
      if (text === want) return;
      const a = want.split('\n'), b = text.split('\n'), at = a.findIndex((l, k) => l !== b[k]);
      bad++; console.log(`seed ${seed}, ${['plain', 'check', 'always,check'][i]}: program ${at} gives ${b[at]} instead of ${a[at]} (--seed ${seed} --show ${at})`);
    });
  }
  console.log(`${n} programs, ${bad} runs differ`);
  process.exitCode = bad ? 1 : 0;
}
