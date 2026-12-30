'use strict';
// What a dispatcher is given and gives back. Programs that use the package undici hand their own to fetch(), WebSocket and EventSource (a
// proxy, a mock, an agent with other options), for one request or, over a symbol, for all: an object with dispatch(options, handler).
const { getGlobalDispatcher } = require('internal/fetch/agent');
const { kStrings } = require('internal/fetch/connection');

/** The dispatcher that a request asks for, or else the one for all. */
function dispatcherOf(own) {
  const dispatcher = own === undefined ? getGlobalDispatcher() : own;
  if (dispatcher) return dispatcher;
  const { AssertionError } = require('assert');
  throw new AssertionError({ message: 'The expression evaluated to a falsy value:\n\n  assert(dispatcher)\n', actual: dispatcher, expected: true, operator: '==' });
}

const text = (v) => (typeof v === 'string' ? v : Buffer.isBuffer(v) ? v.latin1Slice() : `${v}`);
/** The head of an answer as a flat list: name, value, name, value ... */
function headersOf(controller, headers) {
  const strings = controller?.[kStrings];
  if (strings) return strings;
  const raw = controller?.rawHeaders ?? [], out = [];
  const add = (name, value) => { for (const v of Array.isArray(value) ? value : [value]) out.push(text(name), text(v)); };
  if (Array.isArray(raw)) for (let i = 0; i < raw.length; i += 2) add(raw[i], raw[i + 1]);
  else for (const [name, value] of Object.entries(headers ?? {})) add(name, value);
  return out;
}

module.exports = { dispatcherOf, headersOf };
