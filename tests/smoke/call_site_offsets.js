// Places in traces of scripts that begin above the first line or before the first column: the text has them as they are, without a 0, and call sites give null.
'use strict';
const vm = require('vm'); const p = Error.prepareStackTrace;
for (const [lo, co] of [[0, -100], [0, -20], [0, -13], [0, -12], [0, -11], [0, 5], [-5, 0], [-1, -100], [3, -100], [0, -2147483648], [-2147483648, 0]]) for (const code of ['() => { throw new Error("example")}', '\n() => { throw new Error("example")}']) {
  const show = (f) => { try { return f(); } catch (e) { return e; } };
  const f = show(() => vm.runInThisContext(code, { lineOffset: lo, columnOffset: co, filename: 'a.js' })); if (typeof f !== 'function') { console.log(lo, co, String(f)); continue; }
  const e = show(f); Error.prepareStackTrace = (_, s) => [s[0].getLineNumber(), s[0].getColumnNumber(), String(s[0]), s[0].getEnclosingLineNumber?.(), s[0].getEnclosingColumnNumber?.()].join(' '); const g = show(f).stack; Error.prepareStackTrace = p;
  console.log(lo, co, '|', e.stack.split('\n')[1].trim(), '|', g);
}
const bad = (o) => { try { new vm.Script('let x = ;', { filename: 'b.js', ...o }); } catch (e) { console.log(JSON.stringify(e.stack.split('\n').slice(0, 5))); } }; bad({ columnOffset: -100 }); bad({ columnOffset: -4 }); bad({ columnOffset: 4 }); bad({ lineOffset: -4 });
