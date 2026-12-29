'use strict';
// The part of `vm` that is native code in Node; frames of this file do not show in stacks.
const { codes: { ERR_SCRIPT_EXECUTION_INTERRUPTED, ERR_SCRIPT_EXECUTION_TIMEOUT } } = require('internal/errors');
const { realmOf } = require('internal/vm');
const { makeCachedData, acceptsCachedData } = require('internal/vm_cache');

const scripts = new WeakMap();

/** The last `//# name=value` comment of `code`. */
function magicComment(code, name) {
  let found;
  for (const m of code.matchAll(new RegExp(`(?://|/\\*)[#@][ \\t]${name}=([^\\s'"]*)`, 'g'))) found = m[1];
  return found || undefined;
}

const { span } = require('internal/trace_events');

class ContextifyScript {
  constructor(code, filename, lineOffset, columnOffset, cachedData, produceCachedData, key) {
    const id = span('node.vm.script', 'ContextifyScript::New', () => sys.compileScript(code, filename, key, lineOffset, columnOffset), { filename });
    scripts.set(this, { id, code, filename, lineOffset, columnOffset });
    if (cachedData !== undefined) this.cachedDataRejected = !acceptsCachedData(cachedData, code);
    this.sourceURL = magicComment(code, 'sourceURL');
    this.sourceMapURL = magicComment(code, 'sourceMappingURL');
    if (produceCachedData) {
      this.cachedDataProduced = true;
      this.cachedData = makeCachedData(code);
    }
  }
  createCachedData() { return makeCachedData(scripts.get(this).code); }
  runInContext(context, timeout, displayErrors, breakOnSigint) {
    const s = scripts.get(this);
    if (s === undefined) throw new TypeError('Illegal invocation');
    const realm = context === null ? undefined : realmOf(context);
    try {
      return span('node.vm.script', 'RunInContext', () => run(() => sys.runScriptIn(s.id, realm, timeout, breakOnSigint), timeout));
    } catch (err) {
      if (displayErrors) decorate(err, s.code, s.filename, s.lineOffset, s.columnOffset);
      throw err;
    }
  }
}
require('internal/util').likeNative(ContextifyScript);

// ---- running

function run(start, timeout) {
  try { return start(); } catch (err) {
    if (err === null) {
      const reason = sys.stopReason();
      if (reason === 1) throw new ERR_SCRIPT_EXECUTION_TIMEOUT(timeout);
      if (reason === 2) throw new ERR_SCRIPT_EXECUTION_INTERRUPTED();
    }
    throw err;
  }
}

/** Puts the source line of an error thrown by `code` in front of its stack. */
function decorate(err, code, filename, lineOffset, columnOffset) {
  try {
    if (sys.kindOf(Object(err)) !== 'Error') return;
    const { stack } = err;
    if (typeof stack !== 'string' || /^[^\n]*:\d+\n[^\n]*\n *\^/.test(stack)) return;
    const at = stack.indexOf(`${filename}:`, stack.indexOf('\n    at '));
    const frame = stack.indexOf('\n    at ');
    if (frame === -1 || at === -1 || stack.slice(frame + 1, at).includes('\n')) return;
    const [, l, c] = /^(-?\d+):(-?\d+)/.exec(stack.slice(at + filename.length + 1)) ?? [];
    const line = code.split('\n')[l - 1 - lineOffset];
    if (line === undefined) return;
    const column = l - lineOffset === 1 ? c - columnOffset : Number(c);
    err.stack = `${filename}:${l}\n${line}\n${' '.repeat(Math.max(0, caretColumn(line, column) - 1))}^\n\n${stack}`;
  } catch { /* leave it as it is */ }
}

/** V8 points at the `throw`, not at the error being created. */
function caretColumn(line, column) {
  const t = /\bthrow\s+$/.exec(line.slice(0, column - 1));
  return t ? t.index + 1 : column;
}
module.exports = { ContextifyScript, run, caretColumn };
