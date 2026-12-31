'use strict';
// The prompt of `node` without a script.
const { getOption } = require('internal/options');

/** A REPL set up by variables of the environment. */
function createRepl(env, options, done) {
  if (typeof options === 'function') { done = options; options = null; }
  const repl = require('repl');
  const { kStandalone } = require('internal/repl/shared');
  options = { [kStandalone]: true, ignoreUndefined: false, useGlobal: true, breakEvalOnSigint: true, ...options };
  if (Number.parseInt(env.NODE_NO_READLINE, 10)) options.terminal = false;
  if (env.NODE_REPL_MODE) options.replMode = { __proto__: null, strict: repl.REPL_MODE_STRICT, sloppy: repl.REPL_MODE_SLOPPY }[env.NODE_REPL_MODE.toLowerCase().trim()];
  options.replMode ??= repl.REPL_MODE_SLOPPY;
  const size = Number(env.NODE_REPL_HISTORY_SIZE);
  const terminal = 'terminal' in options ? options.terminal : process.stdout.isTTY;
  repl.start(options).setupHistory({ filePath: terminal ? env.NODE_REPL_HISTORY : '', size: size > 0 ? size : 1000, onHistoryFileLoaded: done });
}

/** Starts the REPL for the program's own global object; `code` from --eval runs there first. */
function start(code, evalSource) {
  const { env } = process;
  const external = require('internal/safe_env').safeEnv('NODE_REPL_EXTERNAL_MODULE');
  if (external) { require('internal/modules/cjs/loader').Module._load(external, undefined, true); return; }
  if (getOption('--input-type')) {
    console.error('Cannot specify --input-type for REPL');
    process.exit(9);
  }
  console.log(`Welcome to Node.js ${process.version}.\nType ".help" for more information.`);

  createRepl(env, (err, server) => {
    if (err) throw err;
    server.on('exit', () => {
      if (server.historyManager.isFlushing) server.once('flushHistory', () => process.exit());
      else process.exit();
    });
  });
  if (code === undefined) return;
  // both define these; the prompt keeps its own
  const own = ['module', 'require'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  evalSource(String(code), '[eval]', getOption('--print'));
  for (const [name, descriptor] of own) Object.defineProperty(globalThis, name, descriptor);
}

module.exports = { start, createRepl };
