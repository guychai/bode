'use strict';
const a = require('./build/binding.node'), fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-files-')), said = [];
a.run(dir, (text) => said.push(text));
console.log(said.splice(0).join('\n'));
// what comes later comes from several threads
process.on('exit', () => {
  console.log(said.sort().join('\n'), fs.readdirSync(dir), (fs.statSync(path.join(dir, 'pool')).mode & 0o777).toString(8));
  fs.rmSync(dir, { recursive: true });
});
