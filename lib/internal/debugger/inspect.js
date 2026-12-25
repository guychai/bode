'use strict';
// `node inspect`: a debugger for the terminal, or with --probe one that needs nobody at the prompt. The commands,
// texts and order of steps follow Node's lib/internal/debugger.
const { EventEmitter } = require('events');
const { custom } = require('util').inspect;
const { setTimeout: sleep } = require('timers/promises');
const { launchChildProcess, writeInspectUsageAndExit } = require('internal/debugger/inspect_helpers');

/** Any method of it is a command of the domain; events of the domain are emitted on it. */
function agentOf(domain, client) {
  const agent = new EventEmitter();
  // at the prompt a domain's name alone shows this
  agent.then = (then, otherwise) => Promise.resolve({ [custom]: (depth, { stylize }) => stylize(`[Agent ${domain}]`, 'special') }).then(then, otherwise);
  return new Proxy(agent, { __proto__: null, get: (target, name) => (name in target ? target[name] : (params) => client.callMethod(`${domain}.${name}`, params)) });
}

class NodeInspector {
  #partial = { stdout: '', stderr: '' };
  constructor(options, stdin, stdout) {
    Object.assign(this, { options, stdin, stdout, paused: true, child: null });
    this.client = new (require('internal/debugger/inspect_client'))();
    this.domainNames = ['Debugger', 'HeapProfiler', 'Profiler', 'Runtime'];
    for (const domain of this.domainNames) this[domain] = agentOf(domain, this.client);
    this.client.on('debugEvent', (fullName, params) => { const [domain, name] = fullName.split('.', 2); if (this.domainNames.includes(domain)) this[domain].emit(name, params); });
    const startRepl = require('internal/debugger/inspect_repl')(this);

    process.on('exit', () => this.killChild());
    const leave = () => process.exit(0);
    process.once('SIGTERM', leave);
    process.once('SIGHUP', leave);
    this.#orThrow(async () => {
      await this.run();
      this.repl = await startRepl();
      this.repl.on('exit', leave);
      this.paused = false;
    });
  }
  async #orThrow(fn) { try { await fn(); } catch (err) { process.nextTick(() => { throw err; }); } }

  suspendReplWhile(fn) {
    this.repl?.pause();
    this.stdin.pause();
    this.paused = true;
    return this.#orThrow(async () => {
      await fn();
      this.paused = false;
      this.repl?.resume();
      this.repl?.displayPrompt();
      this.stdin.resume();
    });
  }
  killChild() {
    this.client.reset();
    this.child?.kill();
    this.child = null;
  }
  /** Starts the program, if there is one to start, and connects. */
  async run() {
    this.killChild();
    let { host, port } = this.options;
    const { script, scriptArgs } = this.options;
    if (script) [this.child, port, host] = await launchChildProcess([script, ...scriptArgs], host, port, (text, which) => this.childPrint(text, which));
    this.print(`connecting to ${host}:${port} ..`);
    for (let attempt = 0; attempt < 5; attempt++) {
      this.stdout.write('.');
      try {
        await this.client.connect(port, host);
        this.stdout.write(' ok\n');
        return;
      } catch { await sleep(1000); }
    }
    this.stdout.write(' failed to connect, please retry\n');
    process.exit(1);
  }
  print(text, newline = false) {
    if (this.stdout.isTTY) { this.stdout.cursorTo(0); this.stdout.clearLine(1); } else this.stdout.write('\b');
    this.stdout.write(newline ? `${text}\n` : text);
  }
  /** Shows what the program writes, line by line. */
  childPrint(text, which) {
    const lines = (this.#partial[which] + text).split(/\r\n|\r|\n/);
    this.#partial[which] = lines.at(-1) === '' ? '' : lines.pop();
    if (lines.length === 0) return;
    const shown = lines.map((line) => `< ${line}`).join('\n');
    this.print(shown, true);
    if (!this.paused) this.repl.displayPrompt(true);
  }
}

/** What to debug: a script with its arguments, host:port, or -p and a process. */
function parseTarget([first, ...rest]) {
  const remote = /^([^:]+):(\d+)$/.exec(first), port = /^--port=(\d+)$/.exec(first);
  const options = { host: '127.0.0.1', port: 9229, script: undefined, scriptArgs: [] };
  if (remote) return { ...options, host: remote[1], port: Number(remote[2]) };
  if (port) return { ...options, port: Number(port[1]), script: rest[0], scriptArgs: rest.slice(1) };
  if (first === '-p' && rest.length === 1 && /^\d+$/.test(rest[0])) {
    const pid = Number(rest[0]);
    try { process._debugProcess(pid); } catch (err) {
      if (err.code !== 'ESRCH') throw err;
      process.stderr.write(`Target process: ${pid} doesn't exist.\n`);
      process.exit(1);
    }
    return options;
  }
  return { ...options, script: first, scriptArgs: rest };
}

const kText = { type: 'string' }, kFlag = { type: 'boolean' };
const kOptions = { '__proto__': null, 'cond': kText, 'expr': kText, 'help': { ...kFlag, short: 'h' }, 'json': kFlag, 'max-hit': kText, 'port': kText, 'preview': kFlag, 'probe': kText, 'timeout': kText };
/** 'help', 'probe' or undefined, and the parsed words of the command line. The first option of these decides. */
function parseMode(args) {
  const { tokens } = require('util').parseArgs({ args, allowPositionals: true, options: kOptions, strict: false, tokens: true });
  for (const { kind, name, value, inlineValue } of tokens) {
    if (kind !== 'option') break;
    if (name === 'help' || (name === 'probe' && !inlineValue && (value === '--help' || value === '-h'))) return { mode: 'help' };
    if (name === 'probe') return { mode: 'probe', tokens };
  }
  return {};
}

function start(argv = process.argv.slice(2), stdin = process.stdin, stdout = process.stdout) {
  const invokedAs = `${process.argv0} ${process.argv[1]}`;
  if (argv.length < 1) writeInspectUsageAndExit(invokedAs, undefined, 9);
  const { mode, tokens } = parseMode(argv);
  if (mode === 'help') writeInspectUsageAndExit(invokedAs);
  if (mode === 'probe') {
    const { parseProbeTokens, runProbeMode } = require('internal/debugger/inspect_probe');
    let options;
    try { options = parseProbeTokens(tokens, argv); } catch (err) { writeInspectUsageAndExit(invokedAs, err.message, 9); }
    runProbeMode(stdout, options);
    return;
  }
  const inspector = new NodeInspector(parseTarget(argv), stdin, stdout);
  stdin.resume();
  process.on('uncaughtException', (err) => {
    process.stderr.write(err.code === 'ERR_DEBUGGER_STARTUP_ERROR' ? `${err.message}\n` : `There was an internal error in Node.js. Please report this bug.\n${err.message}\n${err.stack}\n`);
    inspector.child?.kill();
    process.exit(1);
  });
}
module.exports = { start };
