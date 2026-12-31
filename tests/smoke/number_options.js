// Options with a number take it as Node does: without a sign it is one of 64 bits, so -1 is the greatest, and what is no number is 0.
const { spawnSync } = require('child_process');
const show = (option, code) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [option, '-p', code], { encoding: 'utf8' });
  console.log(option, status, stdout.trim(), stderr.split('\n')[0].replace(/^\S+: /, ''));
};
for (const value of ['-1', 'a', '5a', '1.5', '0x10', '99999999999999999999']) show(`--max-http-header-size=${value}`, 'http.maxHeaderSize');
show('--max-http-header-size=-1', 'http.maxHeaderSize > 1e19');
for (const value of ['a', '-1', '2']) show(`--heapsnapshot-near-heap-limit=${value}`, '1');
console.log(spawnSync(process.execPath, ['--env-file-if-exists=', '-p', '1'], { encoding: 'utf8' }).status);
