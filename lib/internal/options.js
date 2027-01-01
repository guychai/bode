'use strict';
// Command-line options: those given, on top of Node's defaults.
const values = new Map([
  ['--unhandled-rejections', ''], ['--warnings', true], ['--deprecation', true], ['--pending-deprecation', false], ['--stack-trace-limit', 10],
  ['--network-family-autoselection', true], ['--experimental-require-module', true], ['--global-search-paths', true], ['--verify-base-objects', false], ['--preserve-symlinks', false],
  ['--preserve-symlinks-main', false], ['--input-type', ''], ['--conditions', []], ['--require', []], ['--import', []], ['--experimental-loader', []],
  ['--max-http-header-size', 16384], ['--insecure-http-parser', false], ['--expose-internals', false], ['--test-udp-no-try-send', false], ['--expose-gc', false], ['--experimental-repl-await', true], ['--eval', undefined], ['--print', false], ['--check', false], ['--interactive', false], ['--disable-warning', []],
  ['--experimental-test-coverage', false], ['--test-update-snapshots', false], ['--test-coverage-include', []], ['--test-coverage-exclude', []], ['--config-file', ''], ['--env-file', []], ['--env-file-if-exists', []], ['--watch', false], ['--watch-path', []],
]);
const defaults = new Map(values);
const kHostObject = Symbol('hostObject'); // of objects that stand for native ones, and cannot be cloned
const hostKinds = []; // functions that know others, which node:v8 cannot serialize
const words = (text) => text.trim().split(/\s+/).map((f) => `--${f}`);
// Options that exist, whether or not they change anything here: those NODE_OPTIONS may hold, and the rest.
const inEnvironment = words(`
  abort-on-uncaught-exception addons allow-addons allow-child-process allow-ffi allow-fs-read allow-fs-vfs allow-fs-write allow-inspector allow-net allow-openssl-store allow-wasi
  allow-worker async-context-frame bench-isolation bench-name-pattern bench-reporter bench-reporter-destination bench-samples bench-warmup conditions cpu-prof cpu-prof-dir
  cpu-prof-interval cpu-prof-name debug-arraybuffer-allocations debug-port deprecation diagnostic-dir disable-proto disable-sigusr1 disable-warning disable-wasm-trap-handler
  disallow-code-generation-from-strings dns-result-order enable-etw-stack-walking enable-fips enable-fips-indicator-events enable-network-family-autoselection enable-source-maps
  entry-url es-module-specifier-resolution experimental-abortcontroller experimental-addon-modules experimental-bench experimental-detect-module experimental-dtls
  experimental-eventsource experimental-fetch experimental-ffi experimental-global-customevent experimental-global-navigator experimental-global-webcrypto
  experimental-import-meta-resolve experimental-import-text experimental-json-modules experimental-loader experimental-modules experimental-package-map
  experimental-print-required-tla experimental-quic experimental-repl-await experimental-report experimental-require-module experimental-shadow-realm
  experimental-specifier-resolution experimental-sqlite experimental-stream-iter experimental-strip-private-modules experimental-strip-types experimental-test-isolation
  experimental-top-level-await experimental-vfs experimental-vm-modules experimental-wasi-unstable-preview1 experimental-wasm-modules experimental-web-worker experimental-websocket
  experimental-webstorage experimental-worker expose-gc extra-info-on-fatal-exception force-async-hooks-checks force-context-aware force-fips
  force-node-api-uncaught-exceptions-policy frozen-intrinsics global-search-paths heap-prof heap-prof-dir heap-prof-interval heap-prof-name heapsnapshot-near-heap-limit
  heapsnapshot-signal http-parser icu-data-dir import input-type insecure-http-parser inspect inspect-brk inspect-port inspect-publish-uid inspect-wait
  interpreted-frames-native-stack jitless loader localstorage-file max-heap-size max-http-header-size max-old-space-size max-old-space-size-percentage max-semi-space-size
  napi-modules network-family-autoselection network-family-autoselection-attempt-timeout no-addons no-allow-addons no-allow-child-process no-allow-ffi no-allow-fs-vfs
  no-allow-inspector no-allow-net no-allow-openssl-store no-allow-wasi no-allow-worker no-async-context-frame no-cpu-prof no-debug-arraybuffer-allocations no-deprecation
  no-disable-sigusr1 no-disable-wasm-trap-handler no-enable-fips no-enable-fips-indicator-events no-enable-source-maps no-entry-url no-experimental-addon-modules
  no-experimental-bench no-experimental-detect-module no-experimental-eventsource no-experimental-ffi no-experimental-global-navigator no-experimental-import-meta-resolve
  no-experimental-import-text no-experimental-print-required-tla no-experimental-repl-await no-experimental-require-module no-experimental-shadow-realm no-experimental-sqlite
  no-experimental-stream-iter no-experimental-strip-private-modules no-experimental-vfs no-experimental-vm-modules no-experimental-web-worker no-experimental-websocket
  no-experimental-webstorage no-extra-info-on-fatal-exception no-force-async-hooks-checks no-force-context-aware no-force-fips no-force-node-api-uncaught-exceptions-policy
  no-frozen-intrinsics no-global-search-paths no-heap-prof no-insecure-http-parser no-inspect no-inspect-brk no-inspect-wait no-network-family-autoselection no-node-snapshot
  no-openssl-legacy-provider no-openssl-shared-config no-pending-deprecation no-permission no-permission-audit no-preserve-symlinks no-preserve-symlinks-main no-report-compact
  no-report-exclude-env no-report-exclude-network no-report-on-fatalerror no-report-on-signal no-report-uncaught-exception no-require-module no-strip-types
  no-test-coverage-include-all no-test-forbid-only no-test-only no-test-randomize no-throw-deprecation no-tls-max-v1.2 no-tls-max-v1.3 no-tls-min-v1.0 no-tls-min-v1.1 no-tls-min-v1.2
  no-tls-min-v1.3 no-trace-deprecation no-trace-env no-trace-env-js-stack no-trace-env-native-stack no-trace-exit no-trace-promises no-trace-sigint no-trace-sync-io no-trace-tls
  no-trace-uncaught no-trace-warnings no-track-heap-objects no-use-bundled-ca no-use-env-proxy no-use-openssl-ca no-use-system-ca no-verify-base-objects no-warnings no-watch
  no-watch-preserve-output no-worker-snapshot no-zero-fill-buffers node-memory-debug node-snapshot openssl-config openssl-legacy-provider openssl-shared-config pending-deprecation
  perf-basic-prof perf-basic-prof-only-functions perf-prof perf-prof-unwinding-info permission permission-audit preserve-symlinks preserve-symlinks-main prof-process
  redirect-warnings report-compact report-dir report-directory report-exclude-env report-exclude-network report-filename report-on-fatalerror report-on-signal report-signal
  report-uncaught-exception require require-module secure-heap secure-heap-min snapshot-blob stack-trace-limit strip-types test-coverage-branches test-coverage-exclude
  test-coverage-functions test-coverage-include test-coverage-include-all test-coverage-lines test-forbid-only test-global-setup test-isolation test-name-pattern test-only
  test-random-seed test-randomize test-reporter test-reporter-destination test-rerun-failures test-shard test-skip-pattern throw-deprecation title tls-cipher-list tls-keylog
  tls-max-v1.2 tls-max-v1.3 tls-min-v1.0 tls-min-v1.1 tls-min-v1.2 tls-min-v1.3 trace-deprecation trace-env trace-env-js-stack trace-env-native-stack trace-event-categories
  trace-event-file-pattern trace-events-enabled trace-exit trace-promises trace-require-module trace-sigint trace-sync-io trace-tls trace-uncaught trace-warnings track-heap-objects
  unhandled-rejections use-bundled-ca use-env-proxy use-largepages use-openssl-ca use-system-ca v8-pool-size verify-base-objects warnings watch watch-kill-signal watch-path
  watch-preserve-output webstorage worker-snapshot zero-fill-buffers
`);
const onlyCommandLine = words(`
  bench build-sea build-snapshot build-snapshot-config check completion-bash config-file env-file env-file-if-exists eval experimental-config-file experimental-default-config-file
  experimental-network-inspection experimental-inspector-network-resource experimental-storage-inspection experimental-worker-inspection experimental-sea-config
  experimental-test-coverage experimental-test-module-mocks experimental-test-tag-filter expose-internals help interactive print prof process-timeout report-on-process-timeout run
  security-revert test test-udp-no-try-send test-concurrency test-force-exit test-timeout test-update-snapshots v8-options version vfs-load inspect-brk-node
`);
// Options that take a value.
const withValue = new Set(words(`
  allow-fs-read allow-fs-write bench-isolation bench-name-pattern bench-reporter bench-reporter-destination bench-samples bench-warmup build-sea build-snapshot-config conditions
  cpu-prof-dir cpu-prof-interval cpu-prof-name debug-port diagnostic-dir disable-proto disable-warning dns-result-order env-file env-file-if-exists es-module-specifier-resolution eval
  experimental-loader experimental-package-map experimental-sea-config experimental-specifier-resolution experimental-test-tag-filter heap-prof-dir
  heap-prof-interval heap-prof-name heapsnapshot-near-heap-limit heapsnapshot-signal icu-data-dir import input-type inspect-port inspect-publish-uid loader localstorage-file
  max-http-header-size max-old-space-size max-old-space-size-percentage network-family-autoselection-attempt-timeout openssl-config process-timeout redirect-warnings report-dir
  report-directory report-filename report-signal require secure-heap secure-heap-min security-revert snapshot-blob stack-size stack-trace-limit test-concurrency
  test-coverage-branches test-coverage-exclude test-coverage-functions test-coverage-include test-coverage-lines test-global-setup test-isolation experimental-test-isolation
  test-name-pattern test-random-seed test-reporter test-reporter-destination test-rerun-failures test-shard test-skip-pattern test-timeout title tls-cipher-list tls-keylog
  trace-event-categories trace-event-file-pattern trace-require-module unhandled-rejections use-largepages v8-pool-size vfs-load watch-kill-signal watch-path
`));
withValue.delete('--experimental-specifier-resolution'); // does nothing, with a value or without
// Those that may be given several times.
const lists = new Set(words(`
  require import conditions env-file env-file-if-exists disable-warning experimental-loader test-name-pattern allow-fs-read allow-fs-write test-reporter test-reporter-destination
  test-skip-pattern experimental-test-tag-filter test-coverage-exclude test-coverage-include bench-name-pattern bench-reporter bench-reporter-destination watch-path
`));
// Those with a number for a value: whole, and what is no number is 0.
const numeric = new Set(words(`
  bench-samples bench-warmup cpu-prof-interval heap-prof-interval heapsnapshot-near-heap-limit max-http-header-size network-family-autoselection-attempt-timeout secure-heap
  secure-heap-min stack-trace-limit test-concurrency test-coverage-branches test-coverage-functions test-coverage-lines test-random-seed test-timeout v8-pool-size max-old-space-size
  stack-size
`));
// Those that may be negative. For the others -1 is the greatest number of 64 bits, so for many of them no limit.
const signed = new Set(words('secure-heap secure-heap-min v8-pool-size heapsnapshot-near-heap-limit'));
const ofBits = (n, isSigned) => (isSigned ? Math.max(-(2 ** 63), Math.min(n, 2 ** 63)) : n < 0 ? Math.max(0, 2 ** 64 + n) : Math.min(n, 2 ** 64));
// Those of V8 with a number: it has to be one, and belongs after a `=`.
const forV8 = new Map([['--stack-size', 'int'], ['--stack-trace-limit', 'int'], ...['--max-old-space-size', '--max-semi-space-size', '--max-heap-size'].map((name) => [name, 'size_t'])]);
const switchesOfV8 = new Set(words('abort-on-uncaught-exception disallow-code-generation-from-strings enable-etw-stack-walking expose-gc interpreted-frames-native-stack jitless prof perf-basic-prof perf-basic-prof-only-functions perf-prof perf-prof-unwinding-info'));
// Those that do nothing, and others that are no switches although they take no value: `--no-` is not for them.
const noSwitches = new Set(words(`
  experimental-abortcontroller experimental-default-config-file experimental-dtls experimental-fetch experimental-global-customevent experimental-global-webcrypto experimental-json-modules
  experimental-modules experimental-quic experimental-report experimental-specifier-resolution experimental-top-level-await experimental-wasi-unstable-preview1 experimental-wasm-modules
  experimental-worker http-parser napi-modules node-memory-debug run trace-events-enabled
`));
const known = new Set([...inEnvironment, ...onlyCommandLine]);
const aliases = {
  '__proto__': null, '-r': '--require', '-e': '--eval', '-p': '--print', '-pe': '--print', '-i': '--interactive', '-c': '--check', '-C': '--conditions', '-v': '--version', '-h': '--help',
  '--es-module-specifier-resolution': '--experimental-specifier-resolution', '--loader': '--experimental-loader', '--experimental-config-file': '--config-file',
  '--debug-port': '--inspect-port', '--report-directory': '--report-dir', '--experimental-test-isolation': '--test-isolation', '--require-module': '--experimental-require-module', '--experimental-strip-types': '--strip-types',
  '--enable-network-family-autoselection': '--network-family-autoselection',
  '--experimental-webstorage': '--webstorage', '--no-experimental-webstorage': '--no-webstorage',
};

const given = new Set(); // names set by someone, rather than defaults
const setOption = (name, value) => {
  given.add(name);
  if (lists.has(name)) values.set(name, [...(values.get(name) ?? []), value]);
  else { values.delete(name); values.set(name, value); } // in the order they are given in
};
const isV8 = (name) => {
  const names = require('internal/v8_options');
  const bare = name.slice(2);
  return names.has(bare) || (bare.startsWith('no') && (names.has(bare.slice(2)) || names.has(bare.replace(/^no-/, ''))));
};
/** Whether an option exists. */
function isKnown(name) {
  name = canonical(name);
  const positive = name.replace(/^--no-/, '--');
  return known.has(name) || values.has(name) || withValue.has(name) || known.has(positive) || values.has(positive) || isV8(name);
}
const canonical = (name) => { name = name.replace(/=.*/s, ''); name = aliases[name] ?? name; return name.startsWith('--') ? `--${name.slice(2).replace(/_/g, '-')}` : name; };

/**
 * Splits argv into {execArgv, rest, set: [name, value] pairs, error}, without taking the options over yet. With a list
 * `unknown`, options that nobody knows go there, as { error, before }, and the rest is read nevertheless.
 */
function parseOptions(args, unknown) {
  const execArgv = [], set = [];
  const fail = (error) => ({ error, execArgv, rest: [], set });
  const isRefused = (error, before) => { unknown?.push({ error, before }); return unknown === undefined; };
  let i = 0;
  for (; i < args.length; i++) {
    let arg = args[i];
    if (arg === '--') { i++; break; }
    if (arg === '-' || arg[0] !== '-') break;
    execArgv.push(arg);
    let value;
    const original = arg;
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    if (eq !== -1) { value = arg.slice(eq + 1); arg = arg.slice(0, eq); }
    const short = arg;
    if (eq === -1 && arg.includes('=') && canonical(arg) !== arg.replace(/=.*/s, '')) { if (isRefused(`bad option: ${original}`)) return fail(`bad option: ${original}`); continue; } // -p=1
    arg = canonical(arg);
    if (arg === '--print') {
      set.push(['--print', true]);
      if (short === '-pe' && (i + 1 >= args.length || args[i + 1][0] === '-')) return fail('--eval requires an argument');
      if (short === '-pe' || (i + 1 < args.length && args[i + 1][0] !== '-')) { // (`--print=x` is --print)
        if (short !== '-pe' || value === undefined) { value = args[++i]; if (value !== undefined) execArgv.push(value); }
        if (value?.startsWith('\\-')) value = value.slice(1);
        set.push(['--eval', value]);
      }
      continue;
    }
    if (arg === '--run') { // without a name it lists what there is
      if (value === undefined && i + 1 < args.length && args[i + 1][0] !== '-') { value = args[++i]; execArgv.push(value); }
      set.push([arg, value ?? '']);
      continue;
    }
    if (arg === '--prof-process') { set.push([arg, true]); i++; break; } // what follows is for the report
    if (arg === '--config-file' || arg === '--experimental-default-config-file') {
      if (value === '' && arg === '--config-file') return fail(`${original} requires an argument`);
      if (value !== undefined && arg !== '--config-file') return fail(`${arg} does not take an argument`);
      set.push(['--config-file', value ?? true]);
      continue;
    }
    if (arg === '--stack-trace-limit' && (value === '' || (value === undefined && (args[i + 1]?.[0] ?? '-') === '-'))) return fail(`${original} requires an argument`);
    if (value === '' && ['--inspect', '--inspect-brk', '--inspect-wait', '--trace-events-enabled'].includes(arg)) return fail(`${original} requires an argument`);
    if (value === '' && forV8.get(arg) === 'size_t') continue; // V8 takes it for 0, which is no limit
    if ((forV8.has(arg) && !/^[ \t]*[+-]?\d+$/.test(value ?? '')) || (arg.startsWith('--no-') && arg !== '--no-stack-trace-limit' && forV8.has(`--${arg.slice(5)}`))) {
      const before = `Error: illegal value for flag ${original} of type ${forV8.get(arg) ?? forV8.get(`--${arg.slice(5)}`)}\nTry --help for options`;
      if (isRefused(`bad option: ${original}`, before)) return { ...fail(`bad option: ${original}`), before };
      continue;
    }
    if (withValue.has(arg)) {
      if (value === undefined) {
        if (i + 1 >= args.length || (args[i + 1][0] === '-' && args[i + 1].length > 1)) return fail(`${original} requires an argument`);
        value = args[++i];
        execArgv.push(value);
        if (value[0] === '\\' && value[1] === '-') value = value.slice(1);
      } else if (value === '' && arg !== '--env-file') return fail(`${original} requires an argument`);
      if (numeric.has(arg)) {
        if (arg.startsWith('--bench-') && !/^\d+$/.test(value)) return fail(`invalid value for ${arg}`);
        value = arg === '--stack-trace-limit' ? Number(value) : ofBits(parseInt(value, 10) || 0, signed.has(arg));
        if (forV8.has(arg) && value >= 2 ** 63) value = 0; // out of bounds: V8 goes on without it
      }
      if (arg === '--vfs-load' && set.some(([name]) => name === arg)) return fail('--vfs-load may only be given once');
      set.push([arg, value]);
      continue;
    }
    if (arg === '--debug' || arg === '--debug-brk') return fail('[DEP0062]: `node --debug` and `node --debug-brk` are invalid. Please use `node --inspect` and `node --inspect-brk` instead.');
    if (!isKnown(arg) || arg.startsWith('--no-no-')) { if (isRefused(`bad option: ${original}`)) return fail(`bad option: ${original}`); continue; }
    if (value !== undefined && switchesOfV8.has(arg.replace(/^--no-/, '--'))) {
      const before = `Error: illegal value for flag ${original} of type bool\nTo set or unset a boolean flag, use --flag or --no-flag.\nTry --help for options`;
      if (isRefused(`bad option: ${original}`, before)) return { ...fail(`bad option: ${original}`), before };
      continue;
    }
    if (arg.startsWith('--no-')) {
      const positive = canonical(`--${arg.slice(5)}`);
      if (withValue.has(positive) || noSwitches.has(positive) || (value !== undefined && /^--(?:inspect(?:-brk|-wait)?|force-fips)$/.test(positive))) return fail(`${original} is an invalid negation because it is not a boolean option`);
      set.push([positive, false]);
    } else {
      set.push([arg, value || true]); // (--permission= is --permission)
    }
  }
  return { execArgv, rest: args.slice(i), set };
}
/** Milliseconds of a duration such as 30s, or undefined. */
function parseTimeout(text) {
  const m = /^(\d+)(ms|s|m|h)$/.exec(text);
  const ms = m && Number(m[1]) * { ms: 1, s: 1000, m: 60000, h: 3600000 }[m[2]];
  return ms > 0 && ms <= Number.MAX_SAFE_INTEGER ? ms : undefined;
}
/** All that is wrong with the options taken together, in the order in which Node finds it. */
function checkTogether() {
  const wrong = [], value = (name) => values.get(name);
  const has = (name) => { const v = value(name); return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== false; };
  const oneOf = (name, ...allowed) => { if (![undefined, ...allowed].includes(value(name))) wrong.push(`invalid value for ${name}`); };
  const either = (name, ...others) => { for (const other of others) if (has(other)) wrong.push(`either ${name} or ${other} can be used, not both`); };
  if (has('--watch-path')) values.set('--watch', true);
  const timeout = value('--process-timeout');
  if (timeout && parseTimeout(timeout) === undefined) wrong.push(`invalid value for --process-timeout: '${timeout}'. Expected a positive integer followed by a unit (ms, s, m or h), e.g. 30s`);
  if (has('--use-openssl-ca')) either('--use-openssl-ca', '--use-bundled-ca');
  for (const name of value('--secure-heap') >= 2 ? ['--secure-heap', '--secure-heap-min'] : []) { const n = value(name); if (n > 0 && (n & (n - 1)) !== 0) wrong.push(`${name} must be a power of 2`); }
  oneOf('--use-largepages', 'on', 'off', 'silent');
  const percentage = value('--max-old-space-size-percentage');
  if (percentage !== undefined && !(/^[\d.]+$/.test(percentage) && Number(percentage) > 0 && Number(percentage) <= 100)) wrong.push(`--max-old-space-size-percentage must be greater than 0 and up to 100. Got: ${percentage}`);
  const inspects = [...values.keys()].find((name) => /^--inspect(-brk|-wait|-brk-node)?$/.test(name) && has(name));
  if (has('--build-snapshot') && inspects !== undefined) wrong.push(`--build-snapshot cannot be used together with ${inspects}`);
  if (!['', 'module', 'commonjs', 'module-typescript', 'commonjs-typescript'].includes(value('--input-type'))) wrong.push('--input-type must be "module","commonjs", "module-typescript" or "commonjs-typescript"');
  if (has('--check')) either('--check', '--eval');
  oneOf('--unhandled-rejections', '', 'warn-with-error-code', 'throw', 'strict', 'warn', 'none');
  if (has('--tls-min-v1.3')) either('--tls-min-v1.3', '--tls-max-v1.2');
  if (has('--use-openssl-ca')) either('--use-openssl-ca', '--use-system-ca');
  if (value('--heapsnapshot-near-heap-limit') < 0) wrong.push('--heapsnapshot-near-heap-limit must not be negative');
  oneOf('--trace-require-module', false, true, 'all', 'no-node-modules');
  if (has('--bench')) {
    either('--bench', '--test');
    oneOf('--bench-isolation', 'process', 'none');
    if (Number(value('--bench-samples')) === 0) wrong.push('--bench-samples must be greater than 0');
    either('--bench', '--check', '--eval', '--interactive', '--watch'); // (--watch-path has set --watch)
  }
  if (has('--test')) {
    oneOf('--test-isolation', 'process', 'none');
    either('--test', '--check', '--eval', '--interactive');
    if (has('--watch-path')) wrong.push('--watch-path cannot be used in combination with --test');
  }
  if (has('--watch')) either('--watch', ...['--check', '--eval', '--interactive', '--test-force-exit'].filter(has).slice(0, 1));
  for (const kind of ['--cpu-prof', '--heap-prof']) for (const what of ['name', 'dir', 'interval']) if (!has(kind) && values.has(`${kind}-${what}`)) wrong.push(`${kind}-${what} must be used with ${kind}`);
  for (const name of values.keys()) if (name.startsWith('--inspect')) { wrong.push(...require('internal/inspector/start').problems()); break; }
  for (const name of ['--bench-samples', '--bench-warmup']) if (values.has(name)) values.set(name, Number(value(name)));
  return wrong;
}
const checkProto = () => ([undefined, '', 'delete', 'throw'].includes(values.get('--disable-proto')) ? [] : ['invalid mode passed to --disable-proto']);
/** What Node looks for when all else is right. */
function checkLast(rest) {
  const wrong = [], timeout = values.get('--process-timeout') || undefined;
  if (!values.get('--experimental-bench') && [...values].some(([name, v]) => /^--bench(-|$)/.test(name) && v !== false)) wrong.push('--experimental-bench is required to use --bench or related options');
  if (timeout === undefined) { if (values.get('--report-on-process-timeout')) wrong.push('--report-on-process-timeout must be used with --process-timeout'); } else {
    const debug = ['--inspect-brk-node', '--inspect-brk', '--inspect-wait', '--inspect', '--inspect-port', '--inspect-publish-uid'].find((name) => given.has(name));
    if (debug !== undefined) wrong.push(`either --process-timeout or ${debug} can be used, not both`);
    if (rest[0] === 'inspect') wrong.push('--process-timeout cannot be used with `node inspect`');
    for (const name of ['--run', '--build-snapshot']) if (given.has(name)) wrong.push(`either --process-timeout or ${name} can be used, not both`);
  }
  if (wrong.length === 0 && values.get('--vfs-load') && !values.get('--experimental-vfs')) wrong.push('--vfs-load requires --experimental-vfs');
  return wrong;
}
/** Splits NODE_OPTIONS: words apart by spaces, with double quotes and backslashes inside them. */
function splitEnvironment(text) {
  const out = [];
  let word = '', quoted = false, any = false;
  for (let i = 0; i < text.length; i++) {
    let c = text[i];
    if (c === '\\' && quoted) { if (++i === text.length) return { error: 'invalid value for NODE_OPTIONS (invalid escape)\n' }; c = text[i]; } else if (c === ' ' && !quoted) { if (any) out.push(word); word = ''; any = false; continue; } else if (c === '"') { quoted = !quoted; any = true; continue; }
    word += c; any = true;
  }
  if (quoted) return { error: 'invalid value for NODE_OPTIONS (unterminated string)\n' };
  if (any) out.push(word);
  return { list: out };
}
const allowedInEnvironment = new Set([...inEnvironment, '-r', '-C']);
const environmentOptions = []; // the words of NODE_OPTIONS
/** The options in NODE_OPTIONS: {set, error}. */
function parseEnvironment(text) {
  const { list, error } = splitEnvironment(text);
  if (error) return { error };
  environmentOptions.push(...list);
  const { error: bad, before, rest = [], set } = parseOptions(list); // (what follows a word that is no option is passed over, as in Node)
  for (const w of list.slice(0, list.length - rest.length)) {
    if (w[0] !== '-') continue;
    const n = canonical(w);
    if (/^--(?:no-)?prof-process$/.test(n) || n.startsWith('--no-no-') || !allowedInEnvironment.has(n) && !allowedInEnvironment.has(w) && !allowedInEnvironment.has(n.replace(/^--no-/, '--'))) return { error: `${w.replace(/=.*/s, '=')} is not allowed in NODE_OPTIONS` };
  }
  if (before) sys.rawDebug(`${before}\n`);
  if (bad) return { error: bad };
  return { set };
}
const wasGiven = (name) => given.has(name);
const isListed = (name) => lists.has(name), isNumeric = (name) => numeric.has(name), takesValue = (name) => withValue.has(name);
/** While an image is made: what modules asked for, with the values. */
let noted = require('internal/moment').asked?.options;
function getOption(name) {
  const value = values.get(name);
  if (noted !== undefined) noted.set(name, value);
  return value;
}
/**
 * The limit of the heap in MiB, without what V8 adds for new objects: half of the memory there is, but not more than 4 GiB. In a container it is three quarters: objects are larger here than in V8,
 * and there the engine looks at what the process has, too (`Vm.pace_to_group`). `group`: what `groupLimit` gave, for who knows it already.
 */
function heapLimit(group) {
  const given = Number(getOption('--max-heap-size')) || Number(getOption('--max-old-space-size')), share = Number(getOption('--max-old-space-size-percentage')) / 100;
  if (given && !share) return given;
  return share ? share * memoryOf(group) : heapShare(group);
}
/** MiB of memory there are: those of the control group, which `group` says if it is known, or of the machine. */
function memoryOf(group = require('internal/memory_limits').groupLimit()) { return (group || sys.sysinfo()[4]) / 1048576; }
/** The same without what the options say, as a worker has it. */
function heapShare(group = require('internal/memory_limits').groupLimit()) {
  return Math.min(4096, Math.floor(memoryOf(group) * (group ? 3 / 4 : 1 / 2)));
}

/** The options given that only V8 knows, as one text. A startup snapshot works with the same ones only. */
const engineFlags = () => [...given].filter((name) => !known.has(name) && !withValue.has(name) && isV8(name)).sort().map((name) => `${name}=${values.get(name)}`).join(' ');

/** What differs from the defaults, written as flags. */
function getOptionsAsFlags() {
  const out = [];
  for (const name of given) {
    if (name === '--eval' || name === '--print' || name === '--config-file') continue;
    const v = values.get(name);
    if (Array.isArray(v)) for (const x of v) out.push(`${name}=${x}`);
    else if (v === true) out.push(name);
    else if (v === false) out.push(name.replace('--', '--no-'));
    else if (v !== undefined) out.push(`${name}=${v}`);
  }
  return out;
}
const { holds, kOptions } = require('internal/moment');
holds({ forget() { noted = undefined; }, renew() { values.clear(); given.clear(); for (const [name, value] of defaults) values.set(name, value); } }, kOptions);
module.exports = {
  kHostObject, hostKinds,
  /** Those of `names` that have a value, the one given last at the end. */
  inOrder: (names) => [...values.keys()].filter((name) => names.includes(name)),
  heapLimit, heapShare, memoryOf,
  given: () => [...given].filter((name) => isV8(name)).map((name) => [name, values.get(name)]),
  wasGiven, isKnown, isV8, isAlias: (name) => aliases[name] !== undefined, checkTogether, checkProto, checkLast, parseTimeout, environmentOptions, isListed, isNumeric, takesValue, canonical, parseEnvironment, allowedInEnvironment, getOption, parseOptions, setOption,
  /** getOption() as Node has it: the port of the inspector comes with its host. */
  getOptionValue(name) {
    if (name !== '--inspect-port') return getOption(name);
    const { target, debugPort } = require('internal/inspector/start');
    return { host: target().host ?? '127.0.0.1', port: target().port ?? debugPort.get() };
  },
  getOptionsAsFlags, getOptionsAsFlagsFromBinding: getOptionsAsFlags, splitEnvironment, engineFlags,
};
