// What is forbidden to a process is forbidden to its workers, whatever their execArgv says.
const { Worker, isMainThread, parentPort } = require('worker_threads'), { spawnSync } = require('child_process');
const probe = () => {
  const t = (f) => { try { return String(f()); } catch (e) { return e.code ?? `${e.name}: ${e.message}`; } };
  return [t(() => Function('return 1')()), t(() => (0, eval)('1')), t(() => typeof ({}).__proto__), t(() => typeof WebAssembly), t(() => process.dlopen({ exports: {} }, '/none.node')), t(() => typeof require('wasi').WASI)].join(', ');
};
if (!isMainThread) parentPort.postMessage(probe());
else if (process.argv[2]) {
  console.log('  itself:', probe());
  const next = ([argv, ...rest]) => { if (argv) new Worker(__filename, { execArgv: argv }).on('message', (m) => console.log(`  worker [${argv}]:`, m)).on('exit', () => next(rest)); };
  next([[], ['--no-warnings']]);
} else for (const a of ['--no-warnings', '--disallow-code-generation-from-strings', '--disable-proto=throw', '--disable-proto=delete', '--jitless', '--no-addons', '--permission --allow-worker --allow-fs-read=*']) console.log(`${a}\n${spawnSync(process.execPath, ['--no-warnings', ...a.split(' '), __filename, 'go'], { encoding: 'utf8' }).stdout}`);
