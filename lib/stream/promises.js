'use strict';
const { isIterable, isNodeStream, isWebStream } = require('internal/streams/utils');
const { pipelineImpl } = require('internal/streams/pipeline');
const { finished } = require('internal/streams/end-of-stream');
function pipeline(...streams) {
  return new Promise((resolve, reject) => {
    let signal, end;
    const last = streams[streams.length - 1];
    if (last && typeof last === 'object' && !isNodeStream(last) && !isIterable(last) && !isWebStream(last)) { const options = streams.pop(); signal = options.signal; end = options.end; }
    const list = streams.length === 1 && Array.isArray(streams[0]) ? streams[0] : streams, fn = list[list.length - 1];
    const stream = pipelineImpl(streams, (err, value) => { if (err) reject(err); else resolve(value); }, { signal, end });
    // Nobody else sees the stream that takes what a last function yields.
    if (typeof fn === 'function' && stream.readable) stream.resume();
  });
}
module.exports = { finished, pipeline };
