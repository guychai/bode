'use strict';
// The language of the environment is that of Intl and of navigator.language, also after the program has set another for its children.
const { execFile } = require('child_process'), assert = require('assert');
const cases = [['de_DE.UTF-8', 'de-DE', '1.234,5'], ['fr', 'fr', '1\u202f234,5'], ['es_419', 'es-419', '1,234.5'], ['iw_IL', 'he-IL', '1,234.5'], ['C.UTF-8', 'en-US', '1,234.5'], [undefined, 'en-US', '1,234.5']];
Promise.all(cases.map(([LANG, tag, number]) => new Promise((resolve) => {
  const { LANG: _, LC_ALL, LC_MESSAGES, ...env } = process.env;
  if (LANG !== undefined) env.LANG = LANG;
  execFile(process.execPath, ['-p', 'process.env.LANG = process.env.LC_ALL = "it_IT"; JSON.stringify([navigator.language, navigator.languages[0], Intl.DateTimeFormat().resolvedOptions().locale, (1234.5).toLocaleString()])'], { env }, (err, out) => {
    assert.deepStrictEqual([LANG, ...JSON.parse(out)], [LANG, tag, tag, tag, number]);
    resolve();
  });
}))).then(() => new Promise((resolve) => {
  // and that of its workers, whatever environment they have
  const program = "const { Worker } = require('worker_threads'); new Worker('console.log(navigator.language, (1234.5).toLocaleString(), String(new Date(0)).includes(\"Mittlere Greenwich-Zeit\"))', { eval: true, env: { ...process.env, LANG: 'es' } })";
  const { LC_ALL, LC_MESSAGES, ...env } = process.env;
  execFile(process.execPath, ['-e', program], { env: { ...env, LANG: 'de_DE.UTF-8', TZ: 'Africa/Abidjan' } }, (err, out) => { assert.strictEqual(out, 'de-DE 1.234,5 true\n'); resolve(); });
})).then(() => console.log('ok'));
