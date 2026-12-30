'use strict';
// The part of `vm` that is native code in Node; frames of this file do not show in stacks.
const { realmOf } = require('internal/vm');
const { makeCachedData, tookCachedData } = require('internal/vm_cache');

const scripts = new WeakMap();

const { span } = require('internal/trace_events');

class ContextifyScript {
  constructor(code, filename, lineOffset, columnOffset, cachedData, produceCachedData, key) {
    const id = span('node.vm.script', 'ContextifyScript::New', () => sys.compileScript(code, filename, key, lineOffset, columnOffset, cachedData), { filename });
    if (cachedData !== undefined) this.cachedDataRejected = !tookCachedData(cachedData, code);
    const comments = sys.scriptComments(id);
    this.sourceURL = comments[1];
    this.sourceMapURL = comments[0];
    scripts.set(this, { id, code, filename, url: comments[1], lineOffset, columnOffset });
    if (produceCachedData) {
      this.cachedDataProduced = true;
      this.cachedData = makeCachedData(id, code);
    }
  }
  createCachedData() { const { id, code } = scripts.get(this); return makeCachedData(id, code); }
  runInContext(context, timeout, displayErrors, breakOnSigint) {
    const s = scripts.get(this);
    if (s === undefined) throw new TypeError('Illegal invocation');
    const realm = context === null ? undefined : realmOf(context);
    try {
      return span('node.vm.script', 'RunInContext', () => run(() => sys.runScriptIn(s.id, realm, timeout, breakOnSigint), timeout));
    } catch (err) {
      if (displayErrors) decorate(err, s);
      throw err;
    }
  }
}
require('internal/util').likeNative(ContextifyScript);

// ---- running

/** (Node makes these natively: their stacks do not name the code.) */
const stopped = (code, message) => Object.assign(new Error(message), { code });
function run(start, timeout) {
  try { return start(); } catch (err) {
    if (err === null) {
      const reason = sys.stopReason();
      if (reason === 1) throw stopped('ERR_SCRIPT_EXECUTION_TIMEOUT', `Script execution timed out after ${timeout}ms`);
      if (reason === 2) throw stopped('ERR_SCRIPT_EXECUTION_INTERRUPTED', 'Script execution was interrupted by `SIGINT`');
    }
    throw err;
  }
}

/** Puts the source line of an error thrown by `code` in front of its stack. */
function decorate(err, { code, filename, url, lineOffset, columnOffset }) {
  try {
    if (sys.kindOf(Object(err)) !== 'Error') return;
    const { stack } = err;
    if (typeof stack !== 'string' || /^[^\n]*:\d+\n[^\n]*\n *\^/.test(stack)) return;
    const thrown = sys.throwLine(err); // wherever that is
    if (thrown?.[0] !== undefined && !thrown[0].startsWith('node:') && thrown[2] !== '') {
      const [file, l, line, column] = thrown;
      err.stack = `${file}:${l}\n${line}\n${line.slice(0, column - 1).replace(/[^\t]/g, ' ')}^\n\n${stack}`;
      return;
    }
    // frames of a script that names itself do not say where it is said to start
    const name = url ?? filename, before = url === undefined ? lineOffset : 0;
    const at = stack.indexOf(`${name}:`, stack.indexOf('\n    at '));
    const frame = stack.indexOf('\n    at ');
    if (frame === -1 || at === -1 || stack.slice(frame + 1, at).includes('\n')) return;
    const [, l, c] = /^(-?\d+):(-?\d+)/.exec(stack.slice(at + name.length + 1)) ?? [];
    const line = code.split(/\r\n|[\n\r\u2028\u2029]/)[l - 1 - before];
    if (line === undefined) return;
    const column = l - before === 1 && url === undefined ? c - columnOffset : Number(c);
    err.stack = `${name}:${l - before + lineOffset}\n${line}\n${' '.repeat(Math.max(0, caretColumn(line, column) - 1))}^\n\n${stack}`;
  } catch { /* leave it as it is */ }
}

/** V8 points at the `throw`, not at the error being created. */
function caretColumn(line, column) {
  const t = /\bthrow\s+$/.exec(line.slice(0, column - 1));
  return t ? t.index + 1 : column;
}
module.exports = { ContextifyScript, run, caretColumn, decorate };
