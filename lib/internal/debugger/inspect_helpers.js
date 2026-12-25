'use strict';
// What the two ways to use `node inspect` share: starting the program to debug, waiting for it, and the usage text.
const { spawn } = require('child_process');
const { codes: { ERR_DEBUGGER_ERROR, ERR_DEBUGGER_STARTUP_ERROR } } = require('internal/errors');

/** Resolves once nobody listens on a port. */
async function portIsFree(host, port, timeout = 3000) {
  if (port === 0) return;
  const { setTimeout: sleep } = require('timers/promises');
  for (const until = Date.now() + timeout; ;) {
    await sleep(150);
    if (Date.now() >= until) throw new ERR_DEBUGGER_STARTUP_ERROR(`Timeout (${timeout}) waiting for ${host}:${port} to be free`);
    const error = await new Promise((resolve) => {
      const socket = require('net').connect(port, host);
      socket.on('error', resolve);
      socket.on('connect', () => { socket.end(); resolve(); });
    });
    if (error?.code === 'ECONNREFUSED') return;
  }
}
/** The program's own options must not turn off what the debugger needs. */
function checkChildArgs(args) {
  const { set, error } = require('internal/options').parseOptions(args);
  let inspects = true, breaks = true;
  for (const [name, value] of set) {
    const on = value !== false;
    if (name === '--inspect') inspects = on;
    else if (name === '--inspect-brk') { breaks = on; inspects ||= on; } else if (name === '--inspect-wait' || name === '--inspect-brk-node') inspects ||= on;
  }
  if (error !== undefined) return; // the program itself reports that
  for (const [ok, name] of [[inspects, '--no-inspect'], [breaks, '--no-inspect-brk']]) if (!ok) throw new ERR_DEBUGGER_STARTUP_ERROR(`${name} is incompatible with node inspect before the child script`);
}
/** Starts a program that waits for a debugger: [child, port, host]. `output` gets (text, 'stdout' | 'stderr'). */
async function launchChildProcess(childArgs, host, port, output, { skipPortPreflight = false } = {}) {
  checkChildArgs(childArgs);
  if (!skipPortPreflight) await portIsFree(host, port);
  const child = spawn(process.execPath, [`--inspect-brk=${port}`, ...childArgs]);
  for (const which of ['stdout', 'stderr']) { child[which].setEncoding('utf8'); child[which].on('data', (text) => output(text, which)); }
  let stderr = '';
  return new Promise((resolve, reject) => {
    const failed = (message) => reject(Object.assign(new ERR_DEBUGGER_STARTUP_ERROR(message), { childStderr: stderr }));
    const onExit = (code, signal) => failed(`Target exited before the inspector was ready${signal !== null ? ` (${signal})` : ` (code ${code})`}`);
    const onError = (err) => failed(err.message);
    const onStderr = (text) => {
      stderr += text;
      const found = /Debugger listening on ws:\/\/\[?(.+?)\]?:(\d+)\//.exec(stderr);
      if (found === null) return;
      child.stderr.removeListener('data', onStderr);
      child.removeListener('exit', onExit);
      child.removeListener('error', onError);
      resolve([child, Number(found[2]), found[1]]);
    };
    child.once('exit', onExit);
    child.once('error', onError);
    child.stderr.on('data', onStderr);
  });
}
/** Resolves when the program stands still at its start, which may be before or after the client has connected. */
async function waitForDebugger(client, call = (method) => client.callMethod(method)) {
  const waiting = Promise.withResolvers(), closed = Promise.withResolvers();
  const onClose = () => closed.reject(new ERR_DEBUGGER_ERROR('Debugger session ended while waiting for target startup'));
  client.once('NodeRuntime.waitingForDebugger', waiting.resolve);
  client.once('close', onClose);
  try {
    await Promise.race([call('NodeRuntime.enable'), closed.promise]);
    await Promise.race([waiting.promise, closed.promise]);
    await Promise.race([call('NodeRuntime.disable'), closed.promise]);
  } finally {
    client.removeListener('NodeRuntime.waitingForDebugger', waiting.resolve);
    client.removeListener('close', onClose);
  }
}

function writeInspectUsageAndExit(invokedAs, message, code = message ? 9 : 0) {
  const out = code === 0 ? process.stdout : process.stderr;
  if (message) out.write(`${message}\n`);
  out.write(`Usage: ${invokedAs} [--port=<port>] [<node-option> ...]
                      [<script> [<script-args>] | <host>:<port> | -p <pid>]
       ${invokedAs} --probe <file>:<line>[:<col>] --expr <expr> [--cond <expr>] [--max-hit <n>]
                      [--probe <file>:<line>[:<col>] --expr <expr> [--cond <expr>] [--max-hit <n>] ...]
                      [--json] [--preview] [--timeout=<ms>] [--port=<port>]
                      [--] [<node-option> ...] <script> [<script-args> ...]

Interactive mode: Starts a live debugging session.

Example:
  $ node inspect script.js

Options:
  --port=<port>         Inspector port for the debuggee (default: 9229)
  <script>              The script to launch and debug.
  <host>:<port>         Remote debugger to connect to.
  -p <pid>              Attach to a running Node.js process by PID

Semantics:
* If neither a script nor a host:port nor -p is provided, node inspect starts
  the REPL.

Non-interactive probe mode: Evaluates expressions whenever execution reaches
specified source locations and prints all the evaluation results to stdout.

Example:
  $ node inspect --probe app.js:10 --expr "user"
                 --probe src/utils.js:5:15 --expr "config.options"
                 --json --preview -- --no-warnings app.js --arg-for-app=foo

Options:
  --probe <file>:<line>[:<col>]
                    Source location of the probe. <file> is matched as a
                    path suffix of every loaded script URL, anchored on
                    a path separator. <line> and the optional <col> are
                    1-based. If <col> is omitted, the probe binds to
                    the first executable column on the line. This option
                    must be immediately followed by a pairing --expr.
  --expr <expr>     Expression to evaluate in the lexical scope of the
                    preceding --probe each time execution reaches it.
                    Avoid probing let/const-bound variables at their
                    declaration site or a ReferenceError may be thrown.
  --cond <expr>     Optional condition for the probe location. The probe only
                    records a hit when <expr> is truthy at the location. A
                    condition that throws is treated as false.
  --max-hit <n>     Per-probe limit on evaluated hits. When not specified,
                    there's no hit limit. When any probe reaches its hit LIMIT,
                    the probing process will detach and report the results.
                    The probed process will continue to run.
  --json            Output JSON if specified, otherwise human-readable text.
  --preview         Include V8 object previews in JSON output.
  --timeout <ms>    Global session timeout (default: 30000).
  --port <port>     Inspector port for the debuggee (default: 0 = random).

Semantics:
* Multiple --probe/--expr pairs are allowed. Same-location --probes share
  a pause and scope, their --exprs are evaluated in command-line order.
* --max-hit scopes to one --probe/--expr pair, so same-location pairs may set
  different limits. --cond scopes to the location, probes sharing a location
  must all share one condition (or none).
* --probe utils.js:<line>[:<col>] matches every loaded utils.js. Pass a
  fuller path e.g. src/utils.js to narrow the match.
* Use -- before any Node.js flags intended for the child process.
* Target errors are surfaced in the report as a terminal 'error' event.
  The probing process exits 0 unless it encounters an error itself.

See https://nodejs.org/api/debugger.html for details, including the
probe output schema.
`);
  process.exit(code);
}

module.exports = { launchChildProcess, waitForDebugger, writeInspectUsageAndExit };
