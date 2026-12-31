// Functions with many local variables, which are all undefined when one begins, whatever lay on the stack before; and texts that are compared with those of the program.
const assert = require('assert');
const names = (n) => Array.from({ length: n }, (_, i) => `v${i}`);
const dirty = (n) => Function('x', `var ${names(n).map((v, i) => `${v} = x + ${i}`).join(', ')}; return [${names(n).join(', ')}].length;`);
const fresh = (n, params) => Function(...names(params).map((v) => v.replace('v', 'p')), 'k', `var ${names(n).join(', ')}; if (k > 5) { ${names(n).map((v, i) => `${v} = k + ${i};`).join(' ')} } var s = 0; ${names(n).map((v) => `if (${v} !== undefined) s++;`).join(' ')} return s;`);
for (const n of [1, 11, 12, 13, 14, 15, 30, 31, 32, 33, 34, 35, 36, 39, 40, 41, 47, 48, 63, 64, 65, 140, 141, 300]) for (const params of [0, 1, 3]) {
  const spoil = dirty(n + 40), f = fresh(n, params), few = Array(params).fill('p');
  for (let i = 0; i < 300; i++) {
    spoil('text'); assert.strictEqual(f(...few, 1), 0); spoil(1.5);
    if (i % 50 === 0) { assert.strictEqual(f(...few, 6), n); assert.strictEqual(f(), 0); assert.strictEqual(f(...few, 2, 3, 4), 0); }
  }
}
// a collection while a function has just begun, on a stack that was used
const deep = Function('f', 'n', `var ${names(70).join(', ')}; if (n > 0) { v69 = { n }; v3 = f(f, n - 1); return v69.n + v3; } globalThis.gc?.(); return v0 === undefined && v68 === undefined ? 0 : NaN;`);
for (let i = 0; i < 200; i++) { dirty(200)({ toString() { return 'o'; } }); assert.strictEqual(deep(deep, 20), 210); }

const kind = (t) => { switch (t) { case '': return 0; case 'a': return 1; case 'div': return 2; case 'some longer name': return 3; case 'dib': return 4; case '\u1234x': return 5; case 'length': return 6; case 7: return 7; case undefined: return 8; default: return -1; } };
const is = (t) => t === 'div' ? 1 : 'dib' == t ? 2 : t != 'length' ? 3 : 4;
const made = (s) => s.slice(0, 1) + s.slice(1), linked = (s) => (s + '-'.repeat(600)).slice(0, s.length), object = { length: 1, dib: 2 };
const all = ['', 'a', 'b', 'div', 'dib', 'diw', 'some longer name', 'some longer nama', '\u1234x', '\u1234y', 'length', 'lengtH', 7, undefined, null, 1.5, object, new String('div')];
const wantKind = [0, 1, -1, 2, 4, -1, 3, -1, 5, -1, 6, -1, 7, 8, -1, -1, -1, -1], wantIs = [3, 3, 3, 1, 2, 3, 3, 3, 3, 3, 4, 3, 3, 3, 3, 3, 3, 3];
for (let r = 0; r < 2000; r++) all.forEach((t, i) => {
  for (const x of typeof t === 'string' ? [t, made(t), linked(t), Object.keys({ [t]: 1 })[0], Buffer.from(t, 'utf16le').toString('utf16le')] : [t]) if (kind(x) !== wantKind[i] || is(x) !== wantIs[i]) assert.fail(`${String(t)}: ${kind(x)} ${is(x)}`);
});
const long = 'x'.repeat(400), far = Function('t', `return t === '${long}${long}' ? 1 : t === '${long}' ? 2 : 3`);
for (let i = 0; i < 2000; i++) { const s = 'x'.repeat(200 + (i & 1)); if (far(s + s) !== (i & 1 ? 3 : 2) || far(s + s + s + s) !== (i & 1 ? 3 : 1)) assert.fail(`long ${i}`); }
console.log('ok');
