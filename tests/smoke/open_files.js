'use strict';
// The process may open as many files as the hard limit allows, whatever the soft one says, and so may what it runs.
const { execFileSync } = require('child_process'), assert = require('assert');
const program = 'const fs = require("fs"), all = []; try { for (let i = 0; i < 300; i++) all.push(fs.openSync("/dev/null")); } catch (e) { console.log(e.code); } all.forEach(fs.closeSync); console.log(all.length, String(require("child_process").execSync("ulimit -Sn; ulimit -Hn")).trim().split("\\n").join())';
for (const [limits, expected] of [['ulimit -Sn 64; ulimit -Hn 500', '300 500,500'], ['ulimit -Sn 100; ulimit -Hn 100', 'EMFILE']]) {
  const out = execFileSync('sh', ['-c', `${limits}; "$0" -e "$1"`, process.execPath, program], { encoding: 'utf8' });
  assert.strictEqual(out.trim().split('\n')[0], expected);
}
console.log('ok');
