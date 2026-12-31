'use strict';
// What a debugger is told while the program stands still: private names, syntax errors in what it asks for, values about to be returned,
// calls of functions that begin where their script does, and scripts that cannot be read.
const inspector = require('inspector'), vm = require('vm');
const s = new inspector.Session();
s.connect();
const ask = (method, params) => { let out; s.post(method, params, (err, r) => { out = err ? err.message : r; }); return out; };
const run = (code, filename) => vm.runInThisContext(code, { filename });
/** Runs `code` and does each of `acts` at a pause of its own. */
function pauses(code, filename, ...acts) {
  s.on('Debugger.paused', hear);
  function hear({ params }) { const top = params.callFrames[0]; acts.shift()?.(top, `${params.reason} in "${top.functionName}" at ${top.location.lineNumber}:${top.location.columnNumber}`); }
  try { run(code, filename); } catch (err) { console.log(`threw ${err.name}: ${err.message}`); }
  s.off('Debugger.paused', hear);
}

ask('Debugger.enable');
s.on('Debugger.scriptFailedToParse', ({ params }) => { if (params.url !== '') console.log('failed to parse', params.url, params.startLine, params.endLine); });

const evaluate = (frame, expression) => {
  const { result, exceptionDetails: e } = ask('Debugger.evaluateOnCallFrame', { callFrameId: frame.callFrameId, expression });
  return e ? `${e.text} ${result.description.split('\n')[0]}` : result.value ?? result.description;
};
pauses('class K { #p = 1; #m() { return 7; } get #g() { return 8; } static #s = 9; m(x) { debugger; return x + this.#p; } static t() { debugger; return this.#s; } }; new K().m(1); K.t();', 'private.js',
  (frame) => { for (const e of ['this.#p', 'this.#p += 4', 'this.#m()', 'this.#g', '#p in this', 'x + this.#p', 'this.#nope', '1 +', 'a b', 'JSON.parse("{")', 'new Function("a b")', 'eval("(")']) console.log(e, '=>', evaluate(frame, e)); },
  (frame) => console.log('this.#s =>', evaluate(frame, 'this.#s')));

for (const expression of ['1 +', 'JSON.parse("{")', 'eval("1 +")', 'new Function("a b")', 'await', '\n\n  )']) {
  const { exceptionDetails: e } = ask('Runtime.evaluate', { expression });
  console.log(JSON.stringify(expression), e.text, e.exception.description.split('\n')[0]);
}

const step = (method) => () => { ask(`Debugger.${method}`); };
const seen = (next) => (frame, where) => { console.log(where, frame.returnValue ? `returns ${frame.returnValue.description}` : ''); next(); };
pauses('function add(a, b) {\n  debugger;\n  return a + b;\n}\nadd(1, 2);', 'returns.js', seen(step('stepOver')), seen(step('stepOver')), seen(step('resume')));

run('function first(a) { return a; }\nclass C { constructor() { this.a = 1; } m() { return 1; } }\nfunction* gen() { yield 1; }\nconst bound = first.bind(null);', 'calls.js');
for (const [name, call] of [['first', 'first(1)'], ['C', 'new C()'], ['C.prototype.m', 'new C().m()'], ['gen', '[...gen()]'], ['bound', 'bound(1)']]) {
  const { breakpointId } = ask('Debugger.setBreakpointOnFunctionCall', { objectId: ask('Runtime.evaluate', { expression: name }).result.objectId });
  let times = 0;
  pauses(call, 'call.js', (frame, where) => { times++; console.log(name, where); step('resume')(); });
  console.log(name, times);
  ask('Debugger.removeBreakpoint', { breakpointId });
}

pauses('let 1 = 2;', 'broken.js');
s.disconnect();
