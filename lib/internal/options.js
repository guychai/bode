'use strict';
// Command-line options: those given, on top of Node's defaults.
const values = new Map([
  ['--unhandled-rejections', ''], ['--warnings', true], ['--deprecation', true], ['--pending-deprecation', false], ['--stack-trace-limit', 10],
  ['--network-family-autoselection', true], ['--experimental-require-module', true], ['--verify-base-objects', false], ['--preserve-symlinks', false],
  ['--preserve-symlinks-main', false], ['--input-type', ''], ['--experimental-default-type', ''], ['--conditions', []], ['--require', []], ['--import', []],
  ['--max-http-header-size', 16384], ['--insecure-http-parser', false], ['--expose-internals', false], ['--expose-gc', false], ['--eval', undefined], ['--print', false], ['--check', false], ['--interactive', false], ['--disable-warning', []],
]);
const withValue = new Set(['--require', '--import', '--conditions', '--eval', '--input-type', '--unhandled-rejections', '--stack-trace-limit', '--max-http-header-size', '--title',
  '--icu-data-dir', '--redirect-warnings', '--diagnostic-dir', '--experimental-default-type', '--dns-result-order', '--disable-proto', '--max-old-space-size', '--loader', '--experimental-loader',
  '--bench-isolation', '--bench-name-pattern', '--bench-reporter', '--bench-reporter-destination', '--bench-samples', '--bench-warmup', '--run',
  '--env-file', '--env-file-if-exists', '--secure-heap', '--secure-heap-min', '--trace-event-categories', '--trace-event-file-pattern', '--test-name-pattern', '--test-reporter', '--test-concurrency', '--test-reporter-destination', '--test-skip-pattern', '--experimental-test-tag-filter', '--test-timeout', '--test-shard', '--test-isolation', '--test-global-setup', '--test-rerun-failures', '--test-random-seed', '--watch-path', '--localstorage-file', '--allow-fs-read', '--allow-fs-write', '--disable-warning', '--stack-size', '--vfs-load']);
const lists = new Set(['--require', '--import', '--conditions', '--env-file', '--env-file-if-exists', '--disable-warning', '--experimental-loader', '--test-name-pattern', '--allow-fs-read', '--allow-fs-write', '--test-reporter', '--test-reporter-destination', '--test-skip-pattern', '--experimental-test-tag-filter', '--bench-reporter', '--bench-reporter-destination']);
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
  allow-natives-syntax bench build-snapshot check expose-internals harmony help interactive print stack-size test trace-gc version eval experimental-sea-config run prof completion-bash
  v8-options security-revert
`);
const known = new Set([...inEnvironment, ...onlyCommandLine]);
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
const canonical = (name) => { name = name.replace(/=.*/s, ''); name = aliases[name] ?? name; return name.startsWith('--') ? `--${name.slice(2).replace(/_/g, '-')}` : name; };
/** Whether an option exists. */
function isKnown(name) {
  name = canonical(name);
  return known.has(name) || values.has(name) || withValue.has(name) || known.has(name.replace(/^--no-/, '--'));
}
/** Whether the next argument belongs to an option when it is not given with "=". */
const takesValue = (name) => { name = canonical(name); return withValue.has(name) || name === '--print'; };
/** What is wrong with the options taken together, if anything. */
function checkTogether() {
  if (!values.get('--experimental-bench')) {
    for (const [name, v] of values) if (/^--bench(-|$)/.test(name) && v !== false) return `--experimental-bench is required to use ${name}`;
  }
  if (!values.get('--bench')) return undefined;
  for (const name of ['--check', '--eval', '--interactive', '--test', '--watch', '--watch-path']) {
    const v = values.get(name);
    if (v !== undefined && v !== false) return `either --bench or ${name === '--watch-path' ? '--watch' : name} can be used, not both`;
  }
  if (!['process', 'none', undefined].includes(values.get('--bench-isolation'))) return 'invalid value for --bench-isolation';
  for (const name of ['--bench-samples', '--bench-warmup']) {
    const v = values.get(name);
    if (v === undefined) continue;
    if (!/^\d+$/.test(v)) return `invalid value for ${name}`;
    if (Number(v) > 0xffffffff) return `${name} is out of range`;
    if (name === '--bench-samples' && Number(v) === 0) return `${name} must be greater than 0`;
    values.set(name, Number(v));
  }
  return undefined;
}
/** Splits NODE_OPTIONS: words apart by spaces, with double quotes and backslashes inside them. */
function splitEnvironment(text) {
  const out = [];
  let word = '', quoted = false, any = false;
  for (let i = 0; i < text.length; i++) {
    let c = text[i];
    if (c === '\\' && quoted) { if (++i === text.length) return { error: 'invalid value for NODE_OPTIONS (invalid escape)' }; c = text[i]; } else if (c === ' ' && !quoted) { if (any) out.push(word); word = ''; any = false; continue; } else if (c === '"') { quoted = !quoted; any = true; continue; }
    word += c; any = true;
  }
  if (quoted) return { error: 'invalid value for NODE_OPTIONS (unterminated string)' };
  if (any) out.push(word);
  return { list: out };
}
const allowedInEnvironment = new Set([...inEnvironment, '-r', '-C']);
const environmentOptions = []; // the words of NODE_OPTIONS
/** Takes options from NODE_OPTIONS; what is wrong with them, if anything. */
function parseEnvironment(text) {
  const { list, error } = splitEnvironment(text);
  if (error) return error;
  environmentOptions.push(...list);
  for (const w of list) {
    if (w[0] !== '-') continue;
    const n = canonical(w);
    if (!allowedInEnvironment.has(n) && !allowedInEnvironment.has(w) && !allowedInEnvironment.has(n.replace(/^--no-/, '--'))) return `${w.replace(/=.*/s, '')} is not allowed in NODE_OPTIONS`;
  }
  const { error: bad, rest } = parseOptions(list);
  if (bad) return bad;
  if (rest.length > 0) return `${rest[0]} is not allowed in NODE_OPTIONS`;
  return undefined;
}
module.exports = { isKnown, canonical, takesValue, checkTogether, environmentOptions, parseEnvironment, allowedInEnvironment, getOption: (name) => values.get(name), parseOptions, setOption };
