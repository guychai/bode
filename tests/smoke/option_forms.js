'use strict';
// Options in odd forms: a value for what takes none, none for what needs one, and `--no-` for what is no switch.
const { execFile } = require('child_process'), assert = require('assert');
const needs = (o) => `BIN: ${o} requires an argument`, noSwitch = (o) => `BIN: ${o} is an invalid negation because it is not a boolean option`;
const ofV8 = (o, type) => `Error: illegal value for flag ${o} of type ${type}`;
const cases = [
  ['--inspect=', needs('--inspect=')], ['--inspect-brk=', needs('--inspect-brk=')], ['--inspect-wait=', needs('--inspect-wait=')], ['--trace-events-enabled=', needs('--trace-events-enabled=')],
  ['--no-experimental-worker', noSwitch('--no-experimental-worker')], ['--no-http-parser=1', noSwitch('--no-http-parser=1')], ['--no-run', noSwitch('--no-run')], ['--no-inspect=1', noSwitch('--no-inspect=1')], ['--no-inspect', ''], ['--no-title', noSwitch('--no-title')], ['--no-stack-trace-limit', noSwitch('--no-stack-trace-limit')],
  ['--no-experimental-default-config-file', noSwitch('--no-experimental-default-config-file')], ['--no-es-module-specifier-resolution', noSwitch('--no-es-module-specifier-resolution')],
  ['--no-expose-gc=1', ofV8('--no-expose-gc=1', 'bool')], ['--perf-prof=x', ofV8('--perf-prof=x', 'bool')], ['--no-max-old-space-size', ofV8('--no-max-old-space-size', 'size_t')], ['--no-stack-size=1', ofV8('--no-stack-size=1', 'int')],
  ['--max-old-space-size=', ''], ['--no-expose-gc', ''], ['--no-warnings=1', ''], ['--print=x', ''],
];
const run = ([option, expected]) => new Promise((resolve) => {
  execFile(process.execPath, [option, ...(option.startsWith('--print') ? [] : ['-p']), '"ran"'], (err, out, told) => {
    assert.deepStrictEqual([option, err?.code ?? 0, out.trim(), told.split('\n')[0].replace(process.execPath, 'BIN')], [option, expected === '' ? 0 : 9, expected === '' ? 'ran' : '', expected]);
    resolve();
  });
});
// (what stands in NODE_OPTIONS)
const inside = ([option, expected]) => new Promise((resolve) => {
  execFile(process.execPath, ['-p', '"ran"'], { env: { ...process.env, NODE_OPTIONS: option } }, (err, out, told) => {
    assert.deepStrictEqual([option, err?.code ?? 0, told.trim().replace(process.execPath, 'BIN')], [option, expected === '' ? 0 : 9, expected]);
    resolve();
  });
});
const outside = (o) => `BIN: ${o} is not allowed in NODE_OPTIONS`;
(async () => {
  await Promise.all([['--prof-process', outside('--prof-process')], ['--prof-process=1', outside('--prof-process=')], ['--no-no-warnings', outside('--no-no-warnings')], ['--no-warnings', '']].map(inside));
  for (let i = 0; i < cases.length; i += 4) await Promise.all(cases.slice(i, i + 4).map(run));
  console.log('ok');
})();
