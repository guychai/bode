// The programs that the counting tools run.
import fs from 'node:fs';
import path from 'node:path';
export const ROOT = path.resolve(import.meta.dirname, '../..'), DIR = path.join(ROOT, 'third_party/packages');
const synthetic = (tail) => `const N = 20000, fs = []; for (let i = 0; i < N; i++) fs.push(new Function('a', 'b', 'let c = a + b; if (a > ' + (1000 + i) + ') { c = c * 2 + a; } ${tail} return c;'));
let s = 0; for (const f of fs) { for (let k = 0; k < 400; k++) s += f(k, 1); } for (const f of fs) s += f(1e6, 1); console.log(s);`;
export function program(what) {
  if (what === 'small' || what === 'tail') { const f = `/tmp/${what}.cjs`; fs.writeFileSync(f, synthetic(what === 'tail' ? 'c = c + a * 3; c = c - b; '.repeat(20) : '')); return [f]; }
  if (what === 'webpack') {
    fs.writeFileSync('/tmp/wp.cjs', `const r = require('module').createRequire(${JSON.stringify(path.join(DIR, 'node_modules/x.js'))}); const webpack = r('webpack');
      webpack({ mode: 'production', context: ${JSON.stringify(DIR)}, entry: { a: r.resolve('moment/moment.js'), b: r.resolve('lodash/lodash.js'), c: r.resolve('immutable/dist/immutable.js') }, output: { path: '/tmp/wpout' }, optimization: { minimize: false } }, (e, s) => { console.log(e ?? s.compilation.errors.length, s?.compilation.modules.size); });`);
    return ['/tmp/wp.cjs'];
  }
  return [path.join(ROOT, 'tools/profile/large.mjs'), what];
}
