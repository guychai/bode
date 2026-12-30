// How an uncaught error is shown: the whole line however long it is, with room for 1020 characters under it, and the same after tabs.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-report-'));
try {
  const run = (name, text, env) => { const file = path.join(dir, name); fs.writeFileSync(file, text); return spawnSync(process.execPath, [file], { encoding: 'utf8', env: { ...process.env, NO_COLOR: undefined, FORCE_COLOR: undefined, ...env } }); };
  for (const n of [10, 600, 3000]) {
    for (const [kind, text, at, marks] of [['throw', `/*${'p'.repeat(n)}*/ throw new Error('x');`, n + 5, 1], ['reject', `/*${'p'.repeat(n)}*/ Promise.reject(new Error('x'));`, n + 20, 1], ['syntax', `/*${'p'.repeat(n)}*/ let let;`, n + 9, 3]]) {
      const [where, line, under, empty, error] = run(`${kind}${n}.js`, text).stderr.split('\n');
      assert.match(where, /\.js:1$/);
      assert.deepStrictEqual([line, under, empty], [text, `${' '.repeat(at)}${'^'.repeat(marks)}`.slice(0, 1020), ''], `${kind} ${n}`);
      assert.match(error, kind === 'syntax' ? /^SyntaxError: / : /^Error: x$/);
    }
  }
  assert.strictEqual(run('tabs.js', '\t\tlet let').stderr.split('SyntaxError').length, 2);
  // nothing between the place and the error if an export is missing
  assert.match(run('missing.mjs', "import { nope } from 'node:fs';").stderr, /^file:.*missing\.mjs:1\nimport \{ nope \} from 'node:fs';\n         \^\^\^\^\nSyntaxError: The requested module 'node:fs' does not provide an export named 'nope'\n/);
  // an error of TypeScript shows the lines around it, and no code of the runtime
  for (const name of ['enum.ts', 'enum.mts', 'enum.cts']) assert.match(run(name, 'let a = 1;\nlet b = 2;\nenum A { B }\nlet c = 3;\n').stderr, /^file:.*enum\.[mc]?ts:3\nlet b = 2;\nenum A \{ B \}\n\^{12}\nlet c = 3;\n\nSyntaxError \[ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX\]: /);
  // FORCE_COLOR counts for the console too, whatever it writes to
  const coloured = run('colour.js', 'console.log({ a: 1 })', { FORCE_COLOR: '1', NO_COLOR: '1' });
  assert.strictEqual(coloured.stdout, '{ a: \u001b[33m1\u001b[39m }\n');
  assert.match(coloured.stderr, /Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set\./);
  // which some modules say as soon as they are loaded
  for (const [text, says] of [["require('assert')", true], ["import('node:test')", true], ["require('util').styleText('red', 'a')", true], ["require('util')", false], ["require('worker_threads')", false]])
    assert.strictEqual(run('quiet.js', text, { FORCE_COLOR: '1', NO_COLOR: '1' }).stderr.includes("'NO_COLOR' env is ignored"), says, text);
} finally { fs.rmSync(dir, { recursive: true }); }
