// Large programs, for measuring: node tools/tmp_big.mjs NAME, in third_party/packages
import { createRequire } from 'node:module'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import v8 from 'node:v8';
const D = path.resolve('third_party/packages'), require = createRequire(D + '/x.js'), name = process.argv[2];
const text = fs.readFileSync(D + '/node_modules/lodash/lodash.js', 'utf8');
process.on('exit', () => { const b = v8.getHeapStatistics().total_allocated_bytes; console.log(`${name}: ${(process.cpuUsage().user / 1e6).toFixed(2)} s, ${(b / 1048576).toFixed(0)} MB`); });
const quiet = () => { process.stdout.write = () => true; };
const RUN = {
  tsc() { const ts = require('typescript'); const p = ts.createProgram([D + '/suites/enum.ts'], { noEmit: true, strict: true, types: ['node'], target: 99, module: 99, moduleResolution: 2, typeRoots: [D + '/node_modules/@types'] }); ts.getPreEmitDiagnostics(p).length; },
  babel() { const b = require('@babel/core'); for (let i = 0; i < 4; i++) b.transformSync(text, { babelrc: false, configFile: false, compact: false, presets: [[require.resolve('@babel/preset-env'), { targets: 'ie 11' }]] }); },
  async eslint() { const { Linter } = require('eslint'); const l = new Linter(), js = require('@eslint/js'); for (let i = 0; i < 5; i++) l.verify(text, [js.configs.recommended]); },
  async prettier() { const p = await import(D + '/node_modules/prettier/index.mjs'); for (let i = 0; i < 3; i++) await p.format(text, { parser: 'babel' }); },
  async webpack() { const w = require('webpack'), d = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-')); fs.writeFileSync(d + '/a.js', 'import _ from "lodash"; import * as r from "react-dom/client"; console.log(_.map([1], (x) => x), r)'); await new Promise((ok, no) => w({ mode: 'production', entry: d + '/a.js', target: 'node', output: { path: d + '/out' }, resolve: { modules: [D + '/node_modules'] }, context: d }, (e, s) => e || s.hasErrors() ? no(e ?? new Error(s.toString())) : ok())); },
  async noble() { const n = D + '/node_modules/@noble/hashes/'; const a = await import(n + 'argon2.js'), s = await import(n + 'sha2.js'), r = await import(n + 'legacy.js'), c = await import(n + 'scrypt.js'); const m = new Uint8Array(32).fill(3); for (let i = 0; i < 15; i++) { a.argon2id('p', 'saltsalt', { t: 1, m: 1024, p: 1 }); c.scrypt('p', 's', { N: 1024, r: 8, p: 1, dkLen: 32 }); for (let k = 0; k < 2000; k++) { s.sha256(m); r.ripemd160(m); s.sha512(m); } } },
};
await RUN[name]();
