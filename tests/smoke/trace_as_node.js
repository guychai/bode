'use strict';
// Trace events: spans that the library times are complete events with their duration, and callbacks of its JavaScript resources stand on the stack.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
fs.writeFileSync(path.join(dir, 'a.js'), "setTimeout(() => {}, 5); setImmediate(() => {}); require('fs').stat(__filename, () => {});");
const { status, stderr } = spawnSync(process.execPath, ['--trace-event-categories', 'node.async_hooks,node.environment,node.bootstrap', 'a.js'], { cwd: dir, encoding: 'utf8' });
assert.strictEqual(status, 0, stderr);
const seen = new Map();
for (const e of JSON.parse(fs.readFileSync(path.join(dir, 'node_trace.1.log'), 'utf8')).traceEvents) seen.set(`${e.ph} ${e.name}`, e);
for (const name of ['b Timeout', 'B Timeout_CALLBACK', 'E Timeout_CALLBACK', 'B Immediate_CALLBACK', 'b FSREQCALLBACK', 'b FSREQCALLBACK_CALLBACK', 'e FSREQCALLBACK_CALLBACK', 'X RunTimers', 'X CheckImmediate']) {
  assert.ok(seen.has(name), `${name} in ${[...seen.keys()]}`);
}
for (const [name, e] of seen) if (name.startsWith('X ')) assert.ok(Number.isInteger(e.dur) && e.dur >= 0, name);
console.log('ok');
