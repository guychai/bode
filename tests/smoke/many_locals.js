// Functions with many locals: each is undefined until it gets a value, also at the second call, in recursion and when a call brings too few arguments.
'use strict';
const counts = [1, 2, 3, 4, 5, 8, 11, 12, 13, 14, 16, 17, 31, 32, 33, 34, 35, 40, 41, 47, 63, 64, 65, 100, 109, 138, 200, 255, 300];
let sum = 0;
for (const n of counts) for (const params of [0, 1, 2, 3, 9]) {
  const names = Array.from({ length: n }, (_, i) => `v${i}`), p = Array.from({ length: params }, (_, i) => `p${i}`);
  const f = new Function('deep', ...p, `'use strict'; let unset = 0;
    ${names.map((v) => `var ${v}`).join('; ')};
    ${names.map((v) => `if (${v} !== undefined) unset++`).join('; ')};
    ${names.map((v, i) => `${v} = ${['i => i', `{ x: ${i} }`, `'t${i}' + deep`, `${i} + 0.5`, `${i}`][i % 5]}`).join('; ')};
    if (deep > 0) unset += arguments.callee_ ?? f(deep - 1);
    ${names.map((v, i) => `if (${[`typeof ${v} !== 'function'`, `${v}.x !== ${i}`, `${v} !== 't${i}' + deep`, `${v} !== ${i} + 0.5`, `${v} !== ${i}`][i % 5]}) unset++`).join('; ')};
    return unset + ${p.length ? p.map((v) => `(${v} === undefined ? 0 : ${v})`).join(' + ') : 0};`.replace('f(deep', 'this.f(deep').replace('arguments.callee_ ?? ', ''));
  const o = { f };
  for (let k = 0; k < 150; k++) { const r = o.f(k % 4, ...p.slice(0, k % (params + 1)).map(() => 1)); if (r !== k % (params + 1)) { console.log('wrong', n, params, k, r); break; } sum += r; }
}
console.log('sum', sum);
