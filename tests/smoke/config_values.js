'use strict';
// What a configuration file may give as the value of an option, and which options it may name.
const { execFile } = require('child_process'), assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'config-values-'));
const wrong = (name) => `Invalid value for --${name}\nFILE: invalid content`, never = (name) => `Unknown or not allowed option ${name} for namespace nodeOptions\nFILE: invalid content`;
const v8 = (name) => `V8 flag --${name} is currently not supported\nFILE: invalid content`, off = (name) => `No-op flag --${name} is currently not supported\nFILE: invalid content`, empty = (name) => `--${name}= requires an argument`;
const cases = [
  ['"title":"t"', ''], ['"title":1', wrong('title')], ['"title":""', empty('title')], ['"import":[""]', empty('import')], ['"disable-warning":["a",""]', empty('disable-warning')],
  ['"max-http-header-size":1000', ''], ['"max-http-header-size":1e3', wrong('max-http-header-size')], ['"max-http-header-size":-0', wrong('max-http-header-size')],
  ['"inspect-port":1234', ''], ['"inspect-port":"1234"', wrong('inspect-port')], ['"inspect-port":-1', wrong('inspect-port')], ['"inspect-port":80', 'must be 0 or in range 1024 to 65535.'],
  ['"heapsnapshot-near-heap-limit":-1', '--heapsnapshot-near-heap-limit must not be negative'],
  ['"max-old-space-size":100', v8('max-old-space-size')], ['"stack-size":900', never('stack-size')], ['"debug-port":0', never('debug-port')], ['"loader":"x"', never('loader')],
  ['"experimental-strip-types":true', never('experimental-strip-types')], ['"strip-types":true', ''], ['"experimental-wasm-modules":true', off('experimental-wasm-modules')], ['"require-module":true', ''],
];
const run = ([body, expected], i) => new Promise((resolve) => {
  const file = path.join(dir, `${i}.json`);
  fs.writeFileSync(file, `{"nodeOptions":{${body}}}`);
  execFile(process.execPath, [`--experimental-config-file=${file}`, '-p', '1'], (err, out, told) => {
    told = told.trim().replaceAll(`${process.execPath}: `, '').replaceAll(file, 'FILE');
    resolve([body, err?.code ?? 0, told]);
    assert.deepStrictEqual([body, err?.code ?? 0, told], [body, expected === '' ? 0 : 9, expected]);
  });
});
(async () => {
  for (let i = 0; i < cases.length; i += 4) await Promise.all(cases.slice(i, i + 4).map((c, k) => run(c, i + k)));
  fs.rmSync(dir, { recursive: true });
  console.log('ok');
})();
