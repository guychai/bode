'use strict';
// The part of `vm` that is native code in Node; frames of this file do not show in stacks.
const { realmOf } = require('internal/vm');
const { makeCachedData, tookCachedData } = require('internal/vm_cache');

const scripts = new WeakMap();
require('internal/options').hostKinds.push((v) => scripts.has(v));

const { span } = require('internal/trace_events');
const { register } = require('internal/natives');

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
      if (displayErrors) decorate(err);
      throw err;
    }
  }
}
register(ContextifyScript.prototype, (script) => {
  const is = scripts.get(script);
  return is && ['Node / ContextifyScript', 0, 'shared', ['(shared function info)', 0, 'script', ['system / Script', 0, 'source', is.code]]];
});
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
    return sys.passOn(err, true); // or this would be where it was thrown
  }
}

/** Puts the line where `err` was thrown in front of its stack. */
function decorate(err) {
  try {
    if (sys.kindOf(Object(err)) !== 'Error') return;
    const thrown = sys.throwLine(err), { stack } = err, { placeOf, isDecorated } = require('internal/process/task_queues');
    if (typeof stack !== 'string' || isDecorated(stack)) return;
    const place = placeOf(err, stack, thrown);
    if (place !== '') err.stack = `${place}\n${stack}`;
  } catch { /* leave it as it is */ }
}

module.exports = { ContextifyScript, run, decorate };
