'use strict';
// The REPL in a terminal: how what is typed is coloured, and that code of several lines is not tried out while it is written.
const assert = require('node:assert');
const repl = require('node:repl');
const { PassThrough } = require('node:stream');
const { setTimeout: wait } = require('node:timers/promises');

(async () => {
  const input = new PassThrough(), output = new PassThrough();
  Object.assign(output, { isTTY: true, columns: 80, rows: 24, getColorDepth: () => 8, hasColors: () => true });
  let shown = '';
  output.on('data', (d) => { shown += d; });
  const r = repl.start({ prompt: '> ', input, output, terminal: true, useColors: true, preview: true });
  await wait(50);
  const typed = async (text) => { shown = ''; for (const c of text) { input.write(c); await wait(5); } await wait(50); return shown; };
  const has = (text, part) => assert.ok(text.includes(part), `${JSON.stringify(text)} lacks ${JSON.stringify(part)}`);
  const number = (n) => `\x1b[33m${n}\x1b[39m`, green = (t) => `\x1b[32m${t}\x1b[39m`;
  has(await typed('1 + 1'), `${number(1)} + ${number(1)}\x1b[8G\n\x1b[90m2\x1b[39m`); // with the result ahead of time
  has(await typed('\r'), `\r\n${number(2)}\n`);
  has(await typed('let s = `a${1}b`'), `${green('`')}${green('a')}\${${number(1)}}${green('b')}${green('`')}`);
  await typed('\r');
  // what no program can have ends the colors
  for (const [text, shown] of [['1 + /[/', `${number(1)} + /[/`], ['1 + 0x1g', `${number(1)} + 0x1g`], ['1 + /* 2', `${number(1)} + /* 2`], ['1 + @a 1', `${number(1)} + @a 1`]]) {
    has(await typed(text), `> ${shown}`);
    r.write(null, { ctrl: true, name: 'u' });
  }
  await typed('[1,\r');
  const last = await typed('2].length');
  has(last, `> [${number(1)},\n| ${number(2)}].length`);
  assert.ok(!last.includes('\x1b[90m'), JSON.stringify(last));
  has(await typed('\r'), number(2));
  r.close();

  // errors: the frame of the input itself is left out, but where it was awaited
  const lines = async (text) => {
    const input = new PassThrough(), output = new PassThrough().setEncoding('utf8');
    const r = repl.start({ prompt: '', input, output, terminal: false });
    input.write(`${text}\n`);
    await wait(100);
    r.close();
    return output.read().trimEnd().split('\n').map((l) => l.replace(/REPL\d+:\d+:\d+/, 'REPL'));
  };
  assert.deepStrictEqual(await lines("Promise.reject(new Error('r')); 0"), ['0', 'Uncaught Error: r']);
  // lines that all come at once, while the first of them is waited for
  assert.deepStrictEqual(await lines('await 1\nawait 2\nawait 3'), ['1', '2', '3']);
  assert.deepStrictEqual(await lines("await Promise.reject(new Error('w'))"), ['Uncaught Error: w', '    at REPL']);
  assert.deepStrictEqual(await lines("function f() { throw new Error('f'); } f()"), ['Uncaught Error: f', '    at f (REPL)']);
  console.log('ok');
})();
