'use strict';
// `--help` and `--completion-bash`. Options without an effect in bode say so.
const { shouldColorize } = require('internal/tty');
const column = 28, width = 40;

const list = (text) => text.trim().split('\n').map((line) => { const i = line.indexOf(' | '); return [line.slice(0, i).trim(), line.slice(i + 3)]; });
const options = list(`
- | read the script from stdin (the default without a file name; interactive if stdin is a terminal)
-- | end of the options for node
--allow-addons | with --permission: addons may be loaded
--allow-child-process | with --permission: child processes may be started
--allow-fs-read=... | with --permission: paths that may be read
--allow-fs-write=... | with --permission: paths that may be written
--allow-inspector | with --permission: the inspector may be used
--allow-net | with --permission: the network may be used
--allow-wasi | with --permission: WASI may be used
--allow-worker | with --permission: worker threads may be started
-c, --check | check the syntax of the script without running it
--completion-bash | print a completion script for bash
-C, --conditions=... | extra conditions for the exports and imports of packages
--config-file=... | read options from a JSON file (node.config.json without a value)
--cpu-prof | write a CPU profile when the process ends; see also --cpu-prof-dir, --cpu-prof-interval and --cpu-prof-name
--disable-sigusr1 | do not open the inspector on SIGUSR1
--disable-warning=... | silence warnings with this code or type
--dns-result-order=... | order of looked up addresses: verbatim, ipv4first or ipv6first
--enable-fips | fail unless a FIPS provider is there; bode has none
--enable-fips-indicator-events | report whether operations are FIPS approved to the crypto.fips.indicator channel
--enable-source-maps | use source maps in stack traces
--env-file=... | set environment variables from a file
--env-file-if-exists=... | the same, but the file may be missing
-e, --eval=... | run this script
--expose-gc | add gc() to the global object
--force-fips | the same as --enable-fips, and cannot be turned off
--heap-prof | write a heap profile when the process ends; see also --heap-prof-dir, --heap-prof-interval and --heap-prof-name
--heapsnapshot-signal=... | write a heap snapshot on this signal
-h, --help | print this text
--icu-data-dir=... | accepted for compatibility: the data of Intl is built in (overrides NODE_ICU_DATA)
--import=... | load an ES module before the script
--input-type=... | what --eval or stdin holds: commonjs or module
--inspect[=[host:]port] | let debuggers connect (default: 127.0.0.1:9229)
--inspect-brk[=[host:]port] | the same, and pause before the program begins
--inspect-port=[host:]port, --debug-port=[host:]port | where the inspector listens once it is opened
--inspect-publish-uid=... | where the address for debuggers is shown: stderr, http or both
--inspect-wait[=[host:]port] | the same as --inspect, and wait for a debugger before the program begins
-i, --interactive | start the REPL even if stdin is not a terminal
--max-http-header-size=... | largest size of HTTP headers in bytes (default: 16384)
--max-old-space-size=... | limit of the heap in MiB
--network-family-autoselection-attempt-timeout=... | time for one address when connecting, in ms
--no-deprecation | silence deprecation warnings
--no-network-family-autoselection | do not try several addresses when connecting
--no-warnings | silence all warnings
--openssl-config=... | accepted for compatibility: there is no OpenSSL to configure
--pending-deprecation | also warn about deprecations that are planned
--permission | restrict what the program may do
--permission-audit | only warn about what --permission would forbid
--preserve-symlinks | keep symbolic links when resolving modules
--preserve-symlinks-main | keep symbolic links when resolving the main module
-p, --print=... | run this script and print its result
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
--process-timeout=... | end the process after a time such as 500ms or 30s
--redirect-warnings=... | write warnings to a file instead of stderr
-r, --require=... | load a CommonJS module before the script
--stack-trace-limit=... | number of frames in stack traces (default: 10)
--test | run the test runner
--test-concurrency=... | number of test files that run at the same time
--test-force-exit | exit once all tests have finished
--test-isolation=... | process or none: where test files run
--test-name-pattern=... | run only tests whose name matches
--test-only | run only tests with the only option
--test-reporter=... | reporter for test results
--test-reporter-destination=... | where the reporter writes to
--test-shard=... | run a part of the test files, such as 1/3
--test-skip-pattern=... | skip tests whose name matches
--test-timeout=... | time a test may take, in ms
--throw-deprecation | throw an error for deprecations
--title=... | title of the process
--tls-cipher-list=... | the default list of TLS ciphers
--trace-deprecation | show stack traces of deprecations
--trace-env | log uses of environment variables to stderr
--trace-env-js-stack | the same, with JavaScript stack traces
--trace-exit | show a stack trace when process.exit() is called
--trace-sigint | show a stack trace on SIGINT
--trace-uncaught | show where uncaught exceptions were thrown
--trace-warnings | show stack traces of warnings
--unhandled-rejections=... | strict, throw, warn, warn-with-error-codes or none
--use-bundled-ca | trust the certificates that come with bode (the default)
--use-openssl-ca | trust the certificates of OpenSSL's default place
--use-strict | treat all code as strict
--use-system-ca | also trust the certificates of the system
-v, --version | print the version
--zero-fill-buffers | fill new Buffers with zeros
`);
const variables = list(`
FORCE_COLOR | when set to 'true', 1, 2, 3, or an empty string, NO_COLOR and NODE_DISABLE_COLORS are ignored
NO_COLOR | same as NODE_DISABLE_COLORS
NODE_DEBUG | ','-separated list of core modules that print debug information
NODE_DISABLE_COLORS | set to 1 to turn colors off
NODE_ICU_DATA | accepted for compatibility: the data of Intl is built in
NODE_NO_WARNINGS | set to 1 to silence warnings
NODE_OPTIONS | options, separated by spaces, that come before those of the command line
NODE_PATH | ':'-separated list of directories to search for modules
NODE_PENDING_DEPRECATION | set to 1 to turn --pending-deprecation on
NODE_PRESERVE_SYMLINKS | set to 1 to turn --preserve-symlinks on
NODE_REDIRECT_WARNINGS | write warnings to this file instead of stderr
NODE_REPL_EXTERNAL_MODULE | path of a module to load in place of the REPL
NODE_REPL_HISTORY | path of the file with the REPL's history
TZ | the time zone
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
  return `${bold('Usage:')} node [options] [ script.js ] [arguments]\n\n${bold('Options:')}\n${table(options, '  ', style('32'))}\n` +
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
