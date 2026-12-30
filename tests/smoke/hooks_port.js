// What hooks of modules have unreferenced goes on between two requests: here a port they listen to, and a timer.
'use strict';
const assert = require('node:assert');
const { register } = require('node:module');
const { MessageChannel } = require('node:worker_threads');

process.removeAllListeners('warning');
const { port1, port2 } = new MessageChannel();
const hooks = `export function initialize({ port }) {
  port.on('message', (m) => port.postMessage('got ' + m)).unref();
  setTimeout(() => port.postMessage('later'), 20).unref();
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`, { data: { port: port2 }, transferList: [port2] });
const got = [];
const late = setTimeout(() => port1.close(), 10000);
port1.on('message', (m) => { got.push(m); if (got.length === 2) { clearTimeout(late); port1.close(); } });
port1.postMessage('it');
process.on('exit', () => assert.deepStrictEqual(got.sort(), ['got it', 'later']));
