'use strict';
// `--help` and `--completion-bash`. Options without an effect in bode say so.
const { shouldColorize } = require('internal/tty');
const column = 28, width = 40;

const list = (text) => text.trim().split('\n').map((line) => { const i = line.indexOf(' | '); return [line.slice(0, i).trim(), line.slice(i + 3)]; });
const options = list(`
- | read the script from stdin (the default without a file name; interactive if stdin is a terminal)
-- | end of the options for node
--abort-on-uncaught-exception | abort on an uncaught error, which leaves a core file
--no-addons | do not load native addons
--allow-addons | with --permission: addons may be loaded
--allow-child-process | with --permission: child processes may be started
--allow-ffi | with --permission: node:ffi may be used
--allow-fs-read=... | with --permission: paths that may be read
--allow-fs-vfs | with --permission: virtual file systems may be mounted
--allow-fs-write=... | with --permission: paths that may be written
--allow-inspector | with --permission: the inspector may be used
--allow-net | with --permission: the network may be used
--allow-openssl-store | with --permission: keys may be loaded from an OpenSSL store
--allow-wasi | with --permission: WASI may be used
--allow-worker | with --permission: worker threads may be started
--no-async-context-frame | accepted for compatibility
--bench | run benchmarks (node:bench)
--bench-isolation=... | process or none: where benchmark files run
--bench-name-pattern=... | run only benchmarks whose name matches
--bench-reporter=... | reporter for the results of benchmarks
--bench-reporter-destination=... | where that reporter writes to
--bench-samples=... | how often each benchmark is measured
--bench-warmup=... | rounds before that which are not counted
--build-sea=... | make a single executable application as this file says
--build-snapshot | run the script and write the heap that it leaves to a snapshot
--build-snapshot-config=... | the same, as this JSON file says
-c, --check | check the syntax of the script without running it
--completion-bash | print a completion script for bash
-C, --conditions=... | extra conditions for the exports and imports of packages
--config-file=... | read options from a JSON file (node.config.json without a value)
--cpu-prof | write a CPU profile when the process ends; see also --cpu-prof-dir, --cpu-prof-interval and --cpu-prof-name
--cpu-prof-dir=... | folder for the files of --cpu-prof
--cpu-prof-interval=... | time between two samples of --cpu-prof, in microseconds
--cpu-prof-name=... | name of the file of --cpu-prof
--no-deprecation | silence deprecation warnings
--diagnostic-dir=... | folder for profiles, snapshots of the heap and reports
--disable-proto=... | delete or throw: what becomes of Object.prototype.__proto__
--disable-sigusr1 | do not open the inspector on SIGUSR1
--disable-warning=... | silence warnings with this code or type
--disable-wasm-trap-handler | accepted for compatibility
--disallow-code-generation-from-strings | eval() and new Function() throw
--dns-result-order=... | order of looked up addresses: verbatim, ipv4first or ipv6first
--enable-etw-stack-walking | accepted for compatibility: only for Windows
--enable-fips | fail unless a FIPS provider is there; bode has none
--enable-fips-indicator-events | report whether operations are FIPS approved to the crypto.fips.indicator channel
--enable-source-maps | use source maps in stack traces
--entry-url | the script is given as a URL
--env-file=... | set environment variables from a file
--env-file-if-exists=... | the same, but the file may be missing
-e, --eval=... | run this script
--experimental-addon-modules | import may load addons (the default)
--experimental-bench | allow node:bench
--experimental-default-config-file | read options from node.config.json
--no-experimental-detect-module | do not run a file as an ES module because of what is in it
--experimental-eventsource | add EventSource to the global object
--no-experimental-ffi | do without node:ffi
--no-experimental-global-navigator | do without navigator on the global object
--experimental-import-meta-resolve | import.meta.resolve() takes the URL of a parent
--experimental-import-text | import files as text with { type: 'text' }
--experimental-inspector-network-resource | debuggers may load source maps and the like through the inspector
--experimental-loader=..., --loader=... | load modules through the hooks of this one
--experimental-network-inspection | show requests to debuggers
--experimental-package-map=... | find packages by this file and not in node_modules
--experimental-print-required-tla | show where a module that is required has a top-level await
--no-experimental-repl-await | no await outside of functions in the REPL
--experimental-sea-config=... | write the blob of a single executable application as this file says
--no-experimental-sqlite | do without node:sqlite
--experimental-storage-inspection | show the storages of the web to debuggers
--experimental-stream-iter | allow node:stream/iter
--experimental-strip-private-modules | also run TypeScript of private packages in node_modules
--experimental-test-coverage | tell which code the tests have run
--experimental-test-module-mocks | tests may replace whole modules
--experimental-test-tag-filter=... | run only tests with tags that match this expression
--experimental-vfs | allow node:vfs
--experimental-vm-modules | add the classes of modules to node:vm
--experimental-web-worker | add the Worker of the web to the global object
--no-experimental-websocket | do without WebSocket on the global object
--experimental-worker-inspection | show worker threads to debuggers
--expose-gc | add gc() to the global object
--no-extra-info-on-fatal-exception | leave out the version of Node.js after an uncaught error
--no-force-async-hooks-checks | accepted for compatibility
--force-context-aware | refuse addons that can only be loaded once
--force-fips | the same as --enable-fips, and cannot be turned off
--force-node-api-uncaught-exceptions-policy | errors in asynchronous callbacks of addons are uncaught errors
--frozen-intrinsics | freeze the built-in objects of the language
--no-global-search-paths | do not search NODE_PATH and the folders in the home directory for modules
--heap-prof | write a heap profile when the process ends; see also --heap-prof-dir, --heap-prof-interval and --heap-prof-name
--heap-prof-dir=... | folder for the files of --heap-prof
--heap-prof-interval=... | bytes between two samples of --heap-prof
--heap-prof-name=... | name of the file of --heap-prof
--heapsnapshot-near-heap-limit=... | write up to so many heap snapshots when the heap is nearly full
--heapsnapshot-signal=... | write a heap snapshot on this signal
-h, --help | print this text
--icu-data-dir=... | accepted for compatibility: the data of Intl is built in (overrides NODE_ICU_DATA)
--import=... | load an ES module before the script
--input-type=... | what --eval or stdin holds: commonjs or module
--insecure-http-parser | accept HTTP messages that break the rules: this is dangerous
--inspect[=[host:]port] | let debuggers connect (default: 127.0.0.1:9229)
--inspect-brk[=[host:]port] | the same, and pause before the program begins
--inspect-port=[host:]port, --debug-port=[host:]port | where the inspector listens once it is opened
--inspect-publish-uid=... | where the address for debuggers is shown: stderr, http or both
--inspect-wait[=[host:]port] | the same as --inspect, and wait for a debugger before the program begins
-i, --interactive | start the REPL even if stdin is not a terminal
--interpreted-frames-native-stack | accepted for compatibility
--jitless | make no machine code
--localstorage-file=... | file that keeps what localStorage holds
--max-http-header-size=... | largest size of HTTP headers in bytes (default: 16384)
--max-old-space-size=... | limit of the heap in MiB
--max-old-space-size-percentage=... | the same as a part of the memory of the machine, in percent
--no-network-family-autoselection | do not try several addresses when connecting
--network-family-autoselection-attempt-timeout=... | time for one address when connecting, in ms
--node-memory-debug | accepted for compatibility
--openssl-config=... | accepted for compatibility: there is no OpenSSL to configure
--openssl-legacy-provider | accepted for compatibility: there is no OpenSSL to configure
--openssl-shared-config | accepted for compatibility, for the same reason
--pending-deprecation | also warn about deprecations that are planned
--permission | restrict what the program may do
--permission-audit | only warn about what --permission would forbid
--preserve-symlinks | keep symbolic links when resolving modules
--preserve-symlinks-main | keep symbolic links when resolving the main module
-p, --print=... | run this script and print its result
--process-timeout=... | end the process after a time such as 500ms or 30s
--prof | write a log of samples for --prof-process
--prof-process | tell what is in the log of --prof
--redirect-warnings=... | write warnings to a file instead of stderr
--report-compact | write diagnostic reports on one line
--report-dir=..., --report-directory=... | where diagnostic reports go
--report-exclude-env | leave the environment out of diagnostic reports
--report-exclude-network | leave network interfaces out of diagnostic reports, and names of hosts
--report-filename=... | name of the diagnostic report's file
--report-on-fatalerror | write a diagnostic report when the heap is full
--report-on-process-timeout | write a diagnostic report when --process-timeout ends the process
--report-on-signal | write a diagnostic report on a signal
--report-signal=... | the signal for --report-on-signal (default: SIGUSR2)
--report-uncaught-exception | write a diagnostic report on an uncaught error
-r, --require=... | load a CommonJS module before the script
--no-require-module, --no-experimental-require-module | require() does not load ES modules
--run=... | run a script of package.json
--secure-heap=... | bytes of locked memory for the private keys of Diffie-Hellman and ECDH (a power of 2)
--secure-heap-min=... | the least that a key takes there (a power of 2)
--snapshot-blob=... | the snapshot to write with --build-snapshot, or else to start from
--stack-trace-limit=... | number of frames in stack traces (default: 10)
--no-strip-types | do not run TypeScript
--test | run the test runner
--test-concurrency=... | number of test files that run at the same time
--test-coverage-branches=... | fail if tests run less than this part of the branches, in percent
--test-coverage-exclude=... | files to leave out of the coverage
--test-coverage-functions=... | the same as --test-coverage-branches for functions
--test-coverage-include=... | files to look at for the coverage
--test-coverage-include-all | count files that no test has loaded, too
--test-coverage-lines=... | the same as --test-coverage-branches for lines
--test-forbid-only | fail if a test has the only option
--test-force-exit | exit once all tests have finished
--test-global-setup=... | module to run before and after all tests
--test-isolation=... | process or none: where test files run
--test-name-pattern=... | run only tests whose name matches
--test-only | run only tests with the only option
--test-random-seed=... | number that decides the order of --test-randomize
--test-randomize | run the tests in a random order
--test-reporter=... | reporter for test results
--test-reporter-destination=... | where the reporter writes to
--test-rerun-failures=... | file that keeps which tests passed, so that only the others run again
--test-shard=... | run a part of the test files, such as 1/3
--test-skip-pattern=... | skip tests whose name matches
--test-timeout=... | time a test may take, in ms
--test-update-snapshots | write the snapshots of tests anew
--throw-deprecation | throw an error for deprecations
--title=... | title of the process
--tls-cipher-list=... | the default list of TLS ciphers
--tls-keylog=... | write the keys of TLS connections to this file: whoever reads it can read them
--tls-max-v1.2 | no version of TLS above 1.2
--tls-max-v1.3 | versions of TLS up to 1.3 (the default)
--tls-min-v1.0 | versions of TLS from 1.0 on, which is not secure
--tls-min-v1.1 | versions of TLS from 1.1 on, which is not secure
--tls-min-v1.2 | versions of TLS from 1.2 on (the default)
--tls-min-v1.3 | no version of TLS below 1.3
--trace-deprecation | show stack traces of deprecations
--trace-env | log uses of environment variables to stderr
--trace-env-js-stack | the same, with JavaScript stack traces
--trace-env-native-stack | the same as --trace-env, with native stack traces
--trace-event-categories=... | record trace events of these kinds, separated by commas
--trace-event-file-pattern=... | name of the file for them, with \${rotation} and \${pid}
--trace-exit | show a stack trace when process.exit() is called
--trace-promises | show a stack trace whenever a promise is made or settled
--trace-require-module=... | show where ES modules are required: all, or no-node-modules
--trace-sigint | show a stack trace on SIGINT
--trace-sync-io | show where synchronous input and output is used after the first turn of the event loop
--trace-tls | show the messages of TLS connections
--trace-uncaught | show where uncaught exceptions were thrown
--trace-warnings | show stack traces of warnings
--track-heap-objects | accepted for compatibility
--unhandled-rejections=... | strict, throw, warn, warn-with-error-codes or none
--use-bundled-ca | trust the certificates that come with bode (the default)
--use-env-proxy | use the proxies of HTTP_PROXY, HTTPS_PROXY and NO_PROXY
--use-largepages=... | accepted for compatibility
--use-openssl-ca | trust the certificates of OpenSSL's default place
--use-strict | treat all code as strict
--use-system-ca | also trust the certificates of the system
--v8-options | show the options of V8 that are accepted
--v8-pool-size=... | accepted for compatibility
-v, --version | print the version
--vfs-load=... | run the program from this folder or archive as a virtual file system
--no-warnings | silence all warnings
--watch | run the program again when its files change
--watch-kill-signal=... | the signal that ends it before that (default: SIGTERM)
--watch-path=... | folder to watch instead of the files that were loaded
--watch-preserve-output | do not clear the terminal before each run
--no-webstorage, --no-experimental-webstorage | do without localStorage and sessionStorage
--no-worker-snapshot | accepted for compatibility
--zero-fill-buffers | fill new Buffers with zeros
`);
const variables = list(`
FORCE_COLOR | when set to 'true', 1, 2, 3, or an empty string, NO_COLOR and NODE_DISABLE_COLORS are ignored
NO_COLOR | same as NODE_DISABLE_COLORS
NODE_DEBUG | ','-separated list of core modules that print debug information
NODE_DISABLE_COLORS | set to 1 to turn colors off
NODE_EXTRA_CA_CERTS | file with more certificates to trust, read once at the start
NODE_ICU_DATA | accepted for compatibility: the data of Intl is built in
NODE_NO_WARNINGS | set to 1 to silence warnings
NODE_OPTIONS | options, separated by spaces, that come before those of the command line
NODE_PATH | ':'-separated list of directories to search for modules
NODE_PENDING_DEPRECATION | set to 1 to turn --pending-deprecation on
NODE_PRESERVE_SYMLINKS | set to 1 to turn --preserve-symlinks on
NODE_REDIRECT_WARNINGS | write warnings to this file instead of stderr
NODE_REPL_EXTERNAL_MODULE | path of a module to load in place of the REPL
NODE_REPL_HISTORY | path of the file with the REPL's history
NODE_TLS_REJECT_UNAUTHORIZED | set to 0 to accept any certificate: this is dangerous
NODE_V8_COVERAGE | folder for files that tell which code has run
TZ | the time zone
UV_THREADPOOL_SIZE | the number of threads for files, compression and cryptography
`);

function wrap(text) {
  const lines = [''];
  for (const word of text.split(' ')) {
    const last = lines.at(-1);
    if (last !== '' && last.length + 1 + word.length > width) lines.push(word);
    else lines[lines.length - 1] = last === '' ? word : `${last} ${word}`;
  }
  return lines;
}
function table(rows, indent, paint) {
  let out = '';
  for (const [name, text] of rows) {
    const lines = wrap(text), room = column - indent.length;
    const head = `${indent}${paint(name)}`;
    if (name.length >= room) out += `${head}\n`;
    else out += `${head}${' '.repeat(room - name.length)}${lines.shift()}\n`;
    for (const line of lines) out += `${' '.repeat(column)}${line}\n`;
  }
  return out;
}
function help() {
  const style = shouldColorize(process.stdout) ? (code) => (text) => `\x1b[${code}m${text}\x1b[0m` : () => String;
  const bold = style('1'), link = (text) => style('4')(style('34')(text));
  return `${bold('Usage:')} node [options] [ script.js ] [arguments]\n       node inspect [options] [ script.js | host:port ] [arguments]\n\n${bold('Options:')}\n${table(options, '  ', style('32'))}\n` +
    `${bold('Environment variables:')}\n${table(variables, '', style('35'))}\nDocumentation of Node.js can be found at ${link('https://nodejs.org/')}\n`;
}
function completion() {
  const names = options.flatMap(([name]) => name.split(', ')).map((n) => n.replace(/=.*/, '')).filter((n) => n.length > 2);
  return `_node_complete() {
  local cur_word options
  cur_word="\${COMP_WORDS[COMP_CWORD]}"
  if [[ "\${cur_word}" == -* ]] ; then
    COMPREPLY=( $(compgen -W '${names.join(' ')}' -- "\${cur_word}") )
    return 0
  else
    COMPREPLY=( $(compgen -f "\${cur_word}") )
    return 0
  fi
}
complete -o filenames -o nospace -o bashdefault -F _node_complete node node_g
`;
}
module.exports = { help, completion };
