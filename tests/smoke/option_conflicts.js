'use strict';
// Everything that is wrong with the options is told at once, and options that nobody knows when all else is right.
const { spawnSync } = require('node:child_process');
for (const args of [
  ['--secure-heap=65537', '--secure-heap-min=6'],
  ['--secure-heap=3', '--max-old-space-size-percentage=0', '--input-type=x'],
  ['--cpu-prof-name=a', '--cpu-prof-dir=b', '--heap-prof-interval=5', '--nope'],
  ['--title=', '--heapsnapshot-near-heap-limit=-1', '--unhandled-rejections=x'],
  ['--nope', '--check', '--no-such=1', '-z'],
  ['--nope', '--disable-proto=x'],
  ['--test', '--check', '--eval=1', '--interactive', '--test-isolation=x'],
  ['--watch', '--eval=1', '--test-force-exit'],
  ['--trace-require-module=x', '--tls-min-v1.3', '--tls-max-v1.2', '--use-openssl-ca', '--use-system-ca', '--use-bundled-ca'],
  ['--bench', '--bench-isolation=x', '--test', '--eval=1'],
  ['--bench-samples=4', '--nope'],
  ['--inspect', '--build-snapshot', '--inspect-publish-uid=a'],
  ['--process-timeout=5', '--run=x'],
  ['--process-timeout=5s', '--run=x', '--inspect-port=0'],
  ['--report-on-process-timeout'],
  ['--vfs-load=x', '--report-on-process-timeout'],
  ['--vfs-load=x'],
  ['--trace-require-module'],
  ['--no-trace-require-module=1'],
  ['--stack-trace-limit'],
]) {
  const { status, stderr } = spawnSync(process.execPath, args, { encoding: 'utf8', input: '' });
  console.log(args.join(' '), status);
  for (const line of stderr.split('\n')) if (line.startsWith(process.execPath)) console.log(' ', line.slice(process.execPath.length + 2));
}
