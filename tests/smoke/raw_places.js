// More integers alive at once than there are registers: random functions of 8 to 60 variables, against the same ones calculated without machine code's help, with calls, exceptions,
// doubles, collections, generators and inner functions in between, which all have to find the values where the interpreter has them.
const assert = require('node:assert');
let seed = 4711;
const int = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % n; }, of = (a) => a[int(a.length)];
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));

/** Statements as data, so that they can be done here and in the function made of them. */
function plan(vars, n) {
  const v = () => int(vars);
  return range(n, () => {
    const k = int(32);
    if (k < 6) return { k: 'bits', d: v(), a: v(), b: v(), op: of(['^', '&', '|']) };
    if (k < 12) return { k: 'add', d: v(), a: v(), b: v(), op: of(['+', '-']) };
    if (k < 16) return { k: 'turn', d: v(), a: v(), n: 1 + int(31) };
    if (k < 18) return { k: 'half', d: v(), a: v() };
    if (k === 18) return { k: 'call', d: v(), a: v() };
    if (k === 19) return { k: 'swap', d: v(), a: v() };
    if (k === 20) return { k: 'wide', d: v(), a: v() };
    if (k === 21) return { k: 'some', d: v(), a: v(), b: v() };
    if (k === 22) return { k: 'throw', d: v(), a: v() };
    if (k === 23) return { k: 'high', d: v(), a: v(), b: v() };
    if (k < 26) return { k: 'keep', d: v(), a: v(), b: v() };
    if (k < 28) return { k: 'inner', d: v(), a: v(), b: v() };
    if (k < 30) return { k: 'busy', d: v(), a: v(), b: v() };
    return { k: 'last', d: v(), parts: range(4 + int(12), () => ({ a: v(), b: v(), c: v(), way: int(5) })) };
  });
}
const LAST = ['(t << ((t + c) & 7))', '(t * ((t & 3) - 1))', '(t >>> ((t ^ c) & 15))', '(t ^ ((t + c) | 0))', '(t >> (t & 3))'];
const last = [(t, c) => t << ((t + c) & 7), (t) => t * ((t & 3) - 1), (t, c) => t >>> ((t ^ c) & 15), (t, c) => t ^ ((t + c) | 0), (t) => t >> (t & 3)];
const text = (s) => {
  const [d, a, b] = [s.d, s.a, s.b].map((i) => 'v' + i);
  switch (s.k) {
    case 'bits': return `${d} = ${a} ${s.op} ${b};`;
    case 'add': return `${d} = (${a} ${s.op} ${b}) | 0;`;
    case 'turn': return `${d} = (${a} << ${s.n}) | (${a} >>> ${32 - s.n});`;
    case 'half': return `h += ${a} / 2; ${d} = (${d} + h) | 0;`;
    case 'call': return `${d} = other(${a}, r) | 0;`;
    case 'swap': return `{ const t = ${d}; ${d} = ${a}; ${a} = t; }`;
    case 'wide': return `${d} = ((${a} >>> 0) % 1000003) | 0;`;
    case 'some': return `if (${a} & 1) ${d} = (${d} + ${b}) | 0; else ${d} ^= 5;`;
    case 'throw': return `try { if ((${a} & 63) === 7) fail(${a}); ${d} = (${d} + 1) | 0; } catch (e) { ${d} = (${d} ^ e.v) | 0; }`;
    // `a` gets another value while an instruction still waits with the old one
    case 'keep': return `${d} = ${a} ^ (${a} = (${b} + 3) | 0, (${b} - ${a}) | 0);`;
    // the arguments are variables there, and change
    case 'inner': return `${d} = (${a} + mix(${a}, ${b})) | 0;`;
    // has as many variables of its own, whose words are the same
    case 'busy': return `${d} = (${a} - busy(${b})) | 0;`;
    // variables of a block, read for the last time while what was read of them before still waits: their registers are the first to go then
    case 'last': return `{ const ${s.parts.map((p, i) => `t${i} = (v${p.a} - v${p.b}) | 0`).join()}; ${d} = ${s.parts.map((p, i) => LAST[p.way].replaceAll('t', `t${i}`).replace('c', `v${p.c}`)).join(' ^ ')}; }`;
    default: return `if (${a} > ${b}) h = (h + ${a}) % 1e9;`;
  }
};
const other = (x, r) => (r % 50 === 0 ? [x, { x }][1].x + 1 : x + 1);
const mix = (x, y) => { x = (x + y) | 0; y ^= x; x = (x << 7) | (x >>> 25); return (x - y) | 0; };
const own = range(40, (i) => 'w' + i), busy = new Function(`return function (x) { let ${own.map((n, i) => `${n} = x ^ ${i * 77}`).join()}; for (let i = 0; i < 2; i++) { ${own.map((n, i) => `${n} = (${n} + ${own[(i + 3) % 40]}) | 0;`).join(' ')} } return (${own.join(' ^ ')}) | 0; }`)();
const check = (n, ...more) => (more.every((x, i) => x === (n ^ i)) ? '' : ' wrong ' + more);
const fail = (v) => { throw Object.assign(new Error('x'), { v }); };
function expected(lines, vars, rounds) {
  const v = range(vars, (i) => Math.imul(i + 1, 0x9e3779b1)); let h = 0.5;
  for (let r = 0; r < rounds; r++) {
    for (const s of lines) {
      const { d, a, b } = s;
      switch (s.k) {
        case 'bits': v[d] = s.op === '^' ? v[a] ^ v[b] : s.op === '&' ? v[a] & v[b] : v[a] | v[b]; break;
        case 'add': v[d] = (s.op === '+' ? v[a] + v[b] : v[a] - v[b]) | 0; break;
        case 'turn': v[d] = (v[a] << s.n) | (v[a] >>> (32 - s.n)); break;
        case 'half': h += v[a] / 2; v[d] = (v[d] + h) | 0; break;
        case 'call': v[d] = (v[a] + 1) | 0; break;
        case 'swap': [v[d], v[a]] = [v[a], v[d]]; break;
        case 'wide': v[d] = ((v[a] >>> 0) % 1000003) | 0; break;
        case 'some': if (v[a] & 1) v[d] = (v[d] + v[b]) | 0; else v[d] ^= 5; break;
        case 'throw': if ((v[a] & 63) === 7) v[d] = (v[d] ^ v[a]) | 0; else v[d] = (v[d] + 1) | 0; break;
        case 'keep': { const x = v[a]; v[a] = (v[b] + 3) | 0; v[d] = x ^ ((v[b] - v[a]) | 0); break; }
        case 'inner': v[d] = (v[a] + mix(v[a], v[b])) | 0; break;
        case 'last': v[d] = s.parts.map((p) => last[p.way]((v[p.a] - v[p.b]) | 0, v[p.c])).reduce((x, y) => x ^ y); break;
        case 'busy': v[d] = (v[a] - busy(v[b])) | 0; break;
        default: if (v[a] > v[b]) h = (h + v[a]) % 1e9;
      }
    }
  }
  return [...v, h].join();
}
for (let t = 0; t < 60; t++) {
  const vars = 8 + int(53), lines = plan(vars, 20 + int(60)), names = range(vars, (i) => 'v' + i);
  // Only the first 96 variables and temporaries of a function have a word. With as many others behind them, all temporaries and the functions that become a part of this one have none.
  const more = t % 3 === 2 ? range(80 + int(40), (i) => 'm' + i) : [];
  const begin = `let ${names.map((n, i) => `${n} = ${Math.imul(i + 1, 0x9e3779b1)}`).join()}, h = 0.5${more.map((n, i) => `, ${n} = n ^ ${i}`).join('')};`, all = `[${names.join()}, h].join()${more.length ? ` + check(n, ${more.join()})` : ''}`, body = lines.map(text).join('\n');
  const plain = new Function('other', 'fail', 'mix', 'busy', 'check', `return function (n) { ${begin} for (let r = 0; r < n; r++) { ${body} } return ${all}; }`)(other, fail, mix, busy, check);
  const rounds = 300, want = expected(lines, vars, rounds);
  for (let k = 0; k < 4; k++) assert.strictEqual(plain(rounds), want, `program ${t}`);
  // pauses in the middle, where all has to be in the frame
  if (t % 3 === 0) {
    const half = lines.length >> 1, gen = new Function('other', 'fail', 'mix', 'busy', `return function* (n) { ${begin} for (let r = 0; r < n; r++) { ${lines.slice(0, half).map(text).join('\n')}\n if (r % 40 === 0) yield r; ${lines.slice(half).map(text).join('\n')} } return ${all}; }`)(other, fail, mix, busy);
    let got; for (const g = gen(rounds); ;) { const s = g.next(); if (s.done) { got = s.value; break; } }
    assert.strictEqual(got, want, `generator ${t}`);
  }
  // a function that is called within has as many of its own, and gives the memory of the first one other numbers
  if (t % 3 === 1) {
    const inner = new Function('plain', `return function (n) { ${begin} for (let r = 0; r < n; r++) { ${names.map((n, i) => `${n} = (${n} + ${names[(i + 1) % vars]}) | 0;`).join(' ')} if (r % 30 === 0) h += plain(2).length * 0; } return ${all}; }`)(plain);
    const v = range(vars, (i) => Math.imul(i + 1, 0x9e3779b1));
    for (let r = 0; r < 200; r++) for (let i = 0; i < vars; i++) v[i] = (v[i] + v[(i + 1) % vars]) | 0;
    for (let k = 0; k < 3; k++) assert.strictEqual(inner(200), [...v, 0.5].join(), `inner ${t}`);
  }
}
