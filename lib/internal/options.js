'use strict';
// Command-line options: those given, on top of Node's defaults.
const values = new Map([
  ['--unhandled-rejections', ''], ['--warnings', true], ['--deprecation', true], ['--pending-deprecation', false], ['--stack-trace-limit', 10],
  ['--network-family-autoselection', true], ['--experimental-require-module', true], ['--verify-base-objects', false], ['--preserve-symlinks', false],
  ['--preserve-symlinks-main', false], ['--input-type', ''], ['--experimental-default-type', ''], ['--conditions', []], ['--require', []], ['--import', []],
  ['--max-http-header-size', 16384], ['--insecure-http-parser', false], ['--expose-internals', false], ['--test-udp-no-try-send', false], ['--expose-gc', false], ['--experimental-repl-await', true], ['--eval', undefined], ['--print', false], ['--check', false], ['--interactive', false], ['--disable-warning', []],
]);
const withValue = new Set(['--require', '--import', '--conditions', '--eval', '--input-type', '--unhandled-rejections', '--stack-trace-limit', '--max-http-header-size', '--title',
  '--icu-data-dir', '--redirect-warnings', '--diagnostic-dir', '--experimental-default-type', '--dns-result-order', '--disable-proto', '--max-old-space-size', '--loader', '--experimental-loader',
  '--env-file', '--env-file-if-exists', '--secure-heap', '--secure-heap-min', '--trace-event-categories', '--trace-event-file-pattern', '--test-name-pattern', '--test-reporter', '--test-concurrency', '--test-reporter-destination', '--test-skip-pattern', '--experimental-test-tag-filter', '--test-timeout', '--test-shard', '--test-isolation', '--test-global-setup', '--test-rerun-failures', '--test-random-seed', '--watch-path', '--localstorage-file', '--allow-fs-read', '--allow-fs-write', '--disable-warning', '--stack-size']);
const lists = new Set(['--require', '--import', '--conditions', '--env-file', '--env-file-if-exists', '--disable-warning', '--experimental-loader', '--test-name-pattern', '--allow-fs-read', '--allow-fs-write', '--test-reporter', '--test-reporter-destination', '--test-skip-pattern', '--experimental-test-tag-filter']);
const aliases = { '-r': '--require', '-e': '--eval', '-p': '--print', '-pe': '--print', '-i': '--interactive', '-c': '--check', '-C': '--conditions', '-v': '--version', '-h': '--help', '--es-module-specifier-resolution': '--experimental-specifier-resolution', '--loader': '--experimental-loader' };

const setOption = (name, value) => {
  if (lists.has(name)) values.set(name, [...(values.get(name) ?? []), value]);
  else values.set(name, value);
};

/** Splits argv into {execArgv, rest}, recording options. */
function parseOptions(args) {
  const execArgv = [];
  let i = 0;
  for (; i < args.length; i++) {
    let arg = args[i];
    if (arg === '--') { i++; break; }
    if (arg === '-' || arg[0] !== '-') break;
    execArgv.push(arg);
    let value;
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    if (eq !== -1) { value = arg.slice(eq + 1); arg = arg.slice(0, eq); }
    const short = arg;
    arg = aliases[arg] ?? arg;
    arg = arg.replace(/_/g, '-');
    if (arg === '--print') {
      values.set('--print', true);
      if (short === '-pe' || value !== undefined || (i + 1 < args.length && args[i + 1][0] !== '-')) {
        if (value === undefined) { value = args[++i]; execArgv.push(value); }
        values.set('--eval', value);
      }
      continue;
    }
    if (withValue.has(arg)) {
      if (value === undefined) {
        if (i + 1 >= args.length) return { error: `${args[i]} requires an argument`, execArgv, rest: [] };
        value = args[++i];
        execArgv.push(value);
      }
      setOption(arg, typeof values.get(arg) === 'number' ? Number(value) : value);
    } else if (arg.startsWith('--no-')) values.set(`--${arg.slice(5)}`, false);
    else values.set(arg, value ?? true);
  }
  return { execArgv, rest: args.slice(i) };
}
module.exports = { getOption: (name) => values.get(name), parseOptions, setOption };
