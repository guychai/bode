'use strict';
// The prompt of `node` without a script.
const { getOption } = require('internal/options');

/** Starts the REPL for the program's own global object; `code` from --eval runs there first. */
function start(code, evalSource) {
  const { env } = process;
  if (env.NODE_REPL_EXTERNAL_MODULE) { require('internal/cjs').Module._load(env.NODE_REPL_EXTERNAL_MODULE, undefined, true); return; }
  if (getOption('--input-type')) {
    console.error('Cannot specify --input-type for REPL');
    process.exit(9);
  }
  console.log(`Welcome to Node.js ${process.version}.\nType ".help" for more information.`);

  const repl = require('repl');
  const { kStandalone } = require('internal/repl/shared');
  const terminal = Number.parseInt(env.NODE_NO_READLINE, 10) ? false : process.stdout.isTTY;
  const strict = env.NODE_REPL_MODE?.toLowerCase().trim() === 'strict';
  const size = Number(env.NODE_REPL_HISTORY_SIZE);
  const server = repl.start({ [kStandalone]: true, useGlobal: true, breakEvalOnSigint: true, terminal, replMode: strict ? repl.REPL_MODE_STRICT : repl.REPL_MODE_SLOPPY });
  server.setupHistory({
    filePath: terminal ? env.NODE_REPL_HISTORY : '',
    size: size > 0 ? size : 1000,
    onHistoryFileLoaded(err) {
      if (err) throw err;
      server.on('exit', () => {
        if (server.historyManager.isFlushing) server.once('flushHistory', () => process.exit());
        else process.exit();
      });
    },
  });
  if (code === undefined) return;
  // both define these; the prompt keeps its own
  const own = ['module', 'require'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  evalSource(String(code), '[eval]', getOption('--print'));
  for (const [name, descriptor] of own) Object.defineProperty(globalThis, name, descriptor);
}

module.exports = { start };
