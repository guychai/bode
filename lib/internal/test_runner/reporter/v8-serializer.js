'use strict';
// The reporter of test files that run() started: events for the parent process. Each frame has the
// header of a serialized value, the length of what follows, and the event with its own header.
const { serialize } = require('v8');
const { serializeError } = require('internal/error_serdes');
module.exports = async function* v8Reporter(source) {
  for await (const { type, data } of source) {
    const error = data.details?.error;
    const body = serialize({ type, data: error ? { ...data, details: { ...data.details, error: serializeError(error) } } : data });
    const head = Buffer.alloc(6);
    head[0] = body[0]; head[1] = body[1];
    head.writeUInt32BE(body.length, 2);
    yield Buffer.concat([head, body]);
  }
};
