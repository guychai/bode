// While the hooks of module.register() are at work the program sleeps: it takes no time of the processor. What they send beside their answers arrives all the same.
'use strict';
const { register } = require('node:module'), assert = require('node:assert'), { MessageChannel } = require('node:worker_threads');
const { port1, port2 } = new MessageChannel(), heard = [];
port1.on('message', (m) => { heard.push(m); if (heard.length === 6) port1.close(); });
process.on('exit', () => assert.strictEqual(heard.join(' '), 'before slow:1 before slow:2 before slow:3'));
process.removeAllListeners('warning');
const hooks = `let port;
export function initialize(p) { port = p; }
export async function resolve(s, c, next) {
  if (!s.startsWith('slow:')) return next(s, c);
  port.postMessage('before');
  await new Promise((done) => setTimeout(done, 200));
  port.postMessage(s);
  return { url: s, format: 'module', shortCircuit: true };
}
export async function load(url, c, next) { return url.startsWith('slow:') ? { format: 'module', source: 'export default ' + JSON.stringify(url), shortCircuit: true } : next(url, c); }`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`, { data: port2, transferList: [port2] });
(async () => {
  await import('node:fs');
  const before = process.threadCpuUsage();
  for (const n of [1, 2, 3]) assert.strictEqual((await import(`slow:${n}`)).default, `slow:${n}`);
  const { user, system } = process.threadCpuUsage(before);
  assert.ok(user + system < 300_000, `${user + system} µs of the processor to wait for 0.6 s`);
})();
