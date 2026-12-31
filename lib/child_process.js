'use strict';
const { ChildProcess, setupChannel, stdioStringToArray, errnoName } = require('internal/child_process');
const {
  codes: { ERR_CHILD_PROCESS_IPC_REQUIRED, ERR_CHILD_PROCESS_STDIO_MAXBUFFER, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE },
  AbortError, genericNodeError,
} = require('internal/errors');
const { validateAbortSignal, validateArray, validateBoolean, validateFunction, validateInt32, validateInteger, validateNumber, validateObject, validateString, validateOneOf } = require('internal/validators');
const { convertToValidSignal, promisify } = require('internal/util');
const { isArrayBufferView } = require('util/types');
const { getValidatedPath } = require('internal/fs_utils');
const { addAbortListener } = require('events');
const permission = require('internal/process/permission');
const spawnChannel = require('diagnostics_channel').channel('child_process');

const MAX_BUFFER = 1024 * 1024;

function validateArgumentNullCheck(arg, name) { if (typeof arg === 'string' && arg.includes('\u0000')) throw new ERR_INVALID_ARG_VALUE(name, arg, 'must be a string without null bytes'); }
function validateArgumentsNullCheck(args, name) { for (let i = 0; i < args.length; ++i) validateArgumentNullCheck(args[i], `${name}[${i}]`); }
function validateTimeout(timeout) { if (timeout != null) validateInteger(timeout, 'timeout', 0); }
function validateMaxBuffer(maxBuffer) { if (maxBuffer != null) validateNumber(maxBuffer, 'options.maxBuffer', 0); }
function sanitizeKillSignal(signal) {
  if (typeof signal === 'string' || typeof signal === 'number') return convertToValidSignal(signal);
  if (signal != null) throw new ERR_INVALID_ARG_TYPE('options.killSignal', ['string', 'number'], signal);
}

let warnedShellArgs = false;
function normalizeSpawnArguments(file, args, options) {
  validateString(file, 'file');
  validateArgumentNullCheck(file, 'file');
  if (file.length === 0) throw new ERR_INVALID_ARG_VALUE('file', file, 'cannot be empty');
  if (Array.isArray(args)) args = args.slice();
  else if (args == null) args = [];
  else if (typeof args !== 'object') throw new ERR_INVALID_ARG_TYPE('args', 'object', args);
  else { options = args; args = []; }
  validateArgumentsNullCheck(args, 'args');
  if (options === undefined) options = {};
  else validateObject(options, 'options');
  options = { __proto__: null, ...options };
  let cwd = options.cwd;
  if (cwd != null) cwd = getValidatedPath(cwd, 'options.cwd');
  if (options.detached != null) validateBoolean(options.detached, 'options.detached');
  if (options.uid != null) validateInt32(options.uid, 'options.uid');
  if (options.gid != null) validateInt32(options.gid, 'options.gid');
  if (options.shell != null && typeof options.shell !== 'boolean' && typeof options.shell !== 'string') throw new ERR_INVALID_ARG_TYPE('options.shell', ['boolean', 'string'], options.shell);
  if (options.argv0 != null) { validateString(options.argv0, 'options.argv0'); validateArgumentNullCheck(options.argv0, 'options.argv0'); }
  if (options.windowsHide != null) validateBoolean(options.windowsHide, 'options.windowsHide');
  let { windowsVerbatimArguments } = options;
  if (windowsVerbatimArguments != null) validateBoolean(windowsVerbatimArguments, 'options.windowsVerbatimArguments');
  if (options.shell) {
    validateArgumentNullCheck(options.shell, 'options.shell');
    if (args.length > 0 && !warnedShellArgs) {
      warnedShellArgs = true;
      process.emitWarning('Passing args to a child process with shell option true can lead to security vulnerabilities, as the arguments are not escaped, only concatenated.', 'DeprecationWarning', 'DEP0190');
    }
    const command = args.length > 0 ? `${file} ${args.join(' ')}` : file;
    // (programs pretend to run elsewhere to see what would be started)
    if (process.platform === 'win32') {
      file = typeof options.shell === 'string' ? options.shell : process.env.comspec || 'cmd.exe';
      if (/^(?:.*\\)?cmd(?:\.exe)?$/i.test(file)) { args = ['/d', '/s', '/c', `"${command}"`]; windowsVerbatimArguments = true; } else args = ['-c', command];
    } else {
      file = typeof options.shell === 'string' ? options.shell : process.platform === 'android' ? '/system/bin/sh' : '/bin/sh';
      args = ['-c', command];
    }
  }
  args.unshift(typeof options.argv0 === 'string' ? options.argv0 : file);
  let env = options.env || process.env;
  const { NODE_V8_COVERAGE } = process.env;
  if (NODE_V8_COVERAGE !== undefined && env !== process.env && !Object.hasOwn(env, 'NODE_V8_COVERAGE')) env = { ...env, NODE_V8_COVERAGE };
  if (permission.enabled) { env = { ...env }; permission.passOn(env, args); }
  const envPairs = [];
  const keys = [];
  for (const key in env) keys.push(key);
  for (const key of keys) {
    const value = env[key];
    if (value === undefined) continue;
    validateArgumentNullCheck(key, `options.env['${key}']`);
    validateArgumentNullCheck(value, `options.env['${key}']`);
    envPairs.push(`${key}=${value}`);
  }
  return { __proto__: null, ...options, args, cwd, detached: Boolean(options.detached), envPairs, file, windowsHide: Boolean(options.windowsHide), windowsVerbatimArguments: Boolean(windowsVerbatimArguments) };
}

function abortChildProcess(child, killSignal, reason) {
  if (!child) return;
  try { if (child.kill(killSignal)) child.emit('error', new AbortError(undefined, { cause: reason })); } catch (err) { child.emit('error', err); }
}

function spawn(file, args, options) {
  options = normalizeSpawnArguments(file, args, options);
  validateTimeout(options.timeout);
  validateAbortSignal(options.signal, 'options.signal');
  const killSignal = sanitizeKillSignal(options.killSignal);
  const child = new ChildProcess();
  if (spawnChannel.hasSubscribers) spawnChannel.publish({ process: child });
  child.spawn(options);
  if (options.timeout > 0) {
    let timer = setTimeout(() => {
      if (timer) { try { child.timedOut = child.kill(killSignal); } catch (err) { child.emit('error', err); } timer = null; }
    }, options.timeout);
    child.once('close', () => { if (timer) { clearTimeout(timer); timer = null; } });
  }
  if (options.signal) {
    const { signal } = options;
    const onAbort = () => abortChildProcess(child, killSignal, signal.reason);
    if (signal.aborted) process.nextTick(onAbort);
    else { const disposable = addAbortListener(signal, onAbort); child.once('exit', disposable[Symbol.dispose]); }
  }
  return child;
}

function fork(modulePath, args = [], options) {
  modulePath = getValidatedPath(modulePath, 'modulePath');
  let execArgv;
  if (args == null) args = [];
  else if (typeof args === 'object' && !Array.isArray(args)) { options = args; args = []; } else validateArray(args, 'args');
  if (options != null) validateObject(options, 'options');
  options = { __proto__: null, ...options, shell: false };
  options.execPath ||= process.execPath;
  validateArgumentNullCheck(options.execPath, 'options.execPath');
  execArgv = options.execArgv || process.execArgv;
  validateArgumentsNullCheck(execArgv, 'options.execArgv');
  if (execArgv === process.execArgv && process._eval != null) {
    const index = execArgv.lastIndexOf(process._eval);
    if (index > 0) { execArgv = execArgv.slice(); execArgv.splice(index - 1, 2); }
  }
  args = [...execArgv, modulePath, ...args];
  if (typeof options.stdio === 'string') options.stdio = stdioStringToArray(options.stdio, 'ipc');
  else if (!Array.isArray(options.stdio)) options.stdio = stdioStringToArray(options.silent ? 'pipe' : 'inherit', 'ipc');
  else if (!options.stdio.includes('ipc')) throw new ERR_CHILD_PROCESS_IPC_REQUIRED('options.stdio');
  return spawn(options.execPath, args, options);
}

function normalizeExecArgs(command, options, callback) {
  validateString(command, 'command');
  validateArgumentNullCheck(command, 'command');
  if (typeof options === 'function') { callback = options; options = undefined; }
  options = { __proto__: null, ...options };
  options.shell = typeof options.shell === 'string' ? options.shell : true;
  return { file: command, options, callback };
}
function exec(command, options, callback) {
  const opts = normalizeExecArgs(command, options, callback);
  return module.exports.execFile(opts.file, opts.options, opts.callback); // (which programs replace)
}

function normalizeExecFileArgs(file, args, options, callback) {
  if (Array.isArray(args)) args = args.slice();
  else if (args != null && typeof args === 'object') { callback = options; options = args; args = null; } else if (typeof args === 'function') { callback = args; options = null; args = null; }
  args ??= [];
  if (typeof options === 'function') callback = options;
  else if (options != null) validateObject(options, 'options');
  options = typeof options === 'function' ? {} : options ?? {};
  if (callback != null) validateFunction(callback, 'callback');
  if (options.argv0 != null) { validateString(options.argv0, 'options.argv0'); validateArgumentNullCheck(options.argv0, 'options.argv0'); }
  return { file, args, options, callback };
}

function execFile(file, args, options, callback) {
  ({ file, args, options, callback } = normalizeExecFileArgs(file, args, options, callback));
  options = { __proto__: null, encoding: 'utf8', timeout: 0, maxBuffer: MAX_BUFFER, killSignal: 'SIGTERM', cwd: null, env: null, shell: false, ...options };
  validateTimeout(options.timeout);
  validateMaxBuffer(options.maxBuffer);
  options.killSignal = sanitizeKillSignal(options.killSignal);
  const child = spawn(file, args, {
    cwd: options.cwd, env: options.env, gid: options.gid, shell: options.shell, signal: options.signal, uid: options.uid, windowsHide: Boolean(options.windowsHide),
    windowsVerbatimArguments: Boolean(options.windowsVerbatimArguments), argv0: options.argv0,
  });
  let encoding;
  const stdout = [], stderr = [];
  if (options.encoding !== 'buffer' && Buffer.isEncoding(options.encoding)) encoding = options.encoding; else encoding = null;
  let outLen = 0, errLen = 0, killed = false, exited = false, timer, ex = null;
  let cmd = file;

  function exithandler(code, signal) {
    if (exited) return;
    exited = true;
    if (timer) { clearTimeout(timer); timer = null; }
    if (!callback) return;
    const out = collect(stdout, child.stdout), errText = collect(stderr, child.stderr);
    if (!ex && code === 0 && signal === null) { callback(null, out, errText); return; }
    if (args?.length) cmd += ` ${args.join(' ')}`;
    ex ??= genericNodeError(`Command failed: ${cmd}\n${errText}`, { code: code < 0 ? errnoName(code) : code, killed: child.killed || killed, signal });
    ex.cmd = cmd;
    ex.timedOut = child.timedOut;
    callback(ex, out, errText);
  }
  const collect = (list, stream) => (encoding || stream?.readableEncoding ? list.join('') : Buffer.concat(list));
  function errorhandler(e) {
    ex = e;
    child.stdout?.destroy();
    child.stderr?.destroy();
    exithandler();
  }
  function kill() {
    child.stdout?.destroy();
    child.stderr?.destroy();
    killed = true;
    try { return child.kill(options.killSignal); } catch (e) { ex = e; exithandler(); }
    return false;
  }
  if (options.timeout > 0) timer = setTimeout(() => { child.timedOut = kill(); timer = null; }, options.timeout);
  const gather = (stream, list, name, get, set) => {
    if (!stream) return;
    if (encoding) stream.setEncoding(encoding);
    stream.on('data', (chunk) => {
      const enc = stream.readableEncoding;
      const length = enc ? Buffer.byteLength(chunk, enc) : chunk.length;
      const slice = enc ? (s, n) => s.slice(0, n) : (s, n) => s.slice(0, n);
      set(get() + length);
      if (get() > options.maxBuffer) {
        const keep = options.maxBuffer - (get() - length);
        list.push(slice(chunk, keep));
        ex = new ERR_CHILD_PROCESS_STDIO_MAXBUFFER(name);
        kill();
      } else list.push(chunk);
    });
  };
  gather(child.stdout, stdout, 'stdout', () => outLen, (n) => { outLen = n; });
  gather(child.stderr, stderr, 'stderr', () => errLen, (n) => { errLen = n; });
  child.addListener('close', exithandler);
  child.addListener('error', errorhandler);
  return child;
}
const customPromiseExecFunction = (orig) => Object.defineProperty((...args) => {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  promise.child = orig(...args, (err, stdout, stderr) => {
    if (err !== null) { err.stdout = stdout; err.stderr = stderr; reject(err); } else resolve({ stdout, stderr });
  });
  return promise;
}, 'name', { __proto__: null, value: orig.name });
for (const fn of [exec, execFile]) Object.defineProperty(fn, promisify.custom, { __proto__: null, enumerable: false, value: customPromiseExecFunction(fn) });

function spawnSync(file, args, options) {
  options = { __proto__: null, maxBuffer: MAX_BUFFER, ...normalizeSpawnArguments(file, args, options) };
  validateTimeout(options.timeout);
  validateMaxBuffer(options.maxBuffer);
  options.killSignal = sanitizeKillSignal(options.killSignal);
  let stdio = options.stdio || 'pipe';
  if (typeof stdio === 'string') stdio = stdioStringToArray(stdio);
  if (Array.isArray(stdio)) { while (stdio.length < 3) stdio.push(undefined); stdio = [...stdio]; } // (the program's own list grows, as in Node)
  options.stdio = stdio;
  if (options.input) {
    if (Array.isArray(options.stdio)) options.stdio[0] = 'pipe';
    if (!isArrayBufferView(options.input) && typeof options.input !== 'string') throw new ERR_INVALID_ARG_TYPE('options.stdio[0]', ['Buffer', 'TypedArray', 'DataView', 'string'], options.input);
  }
  return require('internal/child_process').spawnSync(options);
}

function checkExecSyncError(ret, args, cmd) {
  let err;
  if (ret.error) { err = ret.error; Object.assign(err, ret); } else if (ret.status !== 0) {
    let msg = 'Command failed: ';
    msg += cmd || args.join(' ');
    if (ret.stderr && ret.stderr.length > 0) msg += `\n${ret.stderr.toString()}`;
    err = genericNodeError(msg, ret);
  }
  return err;
}
function execFileSync(file, args, options) {
  ({ file, args, options } = normalizeExecFileArgs(file, args, options));
  const inheritStderr = !options.stdio;
  const ret = spawnSync(file, args, options);
  if (inheritStderr && ret.stderr) process.stderr.write(ret.stderr);
  const errArgs = [options.argv0 || file, ...args];
  const err = checkExecSyncError(ret, errArgs);
  if (err) throw err;
  return ret.stdout;
}
function execSync(command, options) {
  const opts = normalizeExecArgs(command, options, null);
  const inheritStderr = !opts.options.stdio;
  const ret = spawnSync(opts.file, opts.options);
  if (inheritStderr && ret.stderr) process.stderr.write(ret.stderr);
  const err = checkExecSyncError(ret, undefined, command);
  if (err) throw err;
  return ret.stdout;
}
function _forkChild(fd, mode) { require('internal/child_process').setupChildChannel(fd, mode); }

module.exports = { _forkChild, ChildProcess, exec, execFile, execFileSync, execSync, fork, spawn, spawnSync };
