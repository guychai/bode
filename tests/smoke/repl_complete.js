// What the tab key offers after `new`, and which modules it knows.
const repl = require('node:repl');
const { PassThrough } = require('node:stream');
const r = repl.start({ input: new PassThrough(), output: new PassThrough(), terminal: false });
r.context.obj = { fn() {}, map: Map };
const lines = ['new Map().ge', 'new Map([[1, 2]]).ge', '(new Map()).ge', '[new Map()].fl', 'x = new obj.map().ge', 'typeof new Map().ge', 'new Map().get.na', 'obj.fn().to', 'new Map(obj.fn()).ge', 'require("node:'];
(function next() {
  const line = lines.shift();
  if (line === undefined) { r.close(); return; }
  r.complete(line, (err, [names, on]) => { console.log(line, names.join(' '), on); next(); });
})();
