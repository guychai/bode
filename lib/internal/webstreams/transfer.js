'use strict';
// Moving a stream into a structured clone: the original stays locked by a pipe that feeds the clone.
const { handled, INTERNAL } = require('internal/webstreams/util');
const refuseLocked = (stream, name) => { if (stream.locked) throw new DOMException(`Cannot transfer a locked ${name}`, 'DataCloneError'); };

/** A writable and a readable side; chunks are cloned on the way, and errors and backpressure cross. */
function channel() {
  let source, sink, wanted = Promise.withResolvers();
  const readable = new ReadableStream({
    start(c) { source = c; },
    pull() { wanted.resolve(); },
    cancel(reason) { sink.error(structuredClone(reason)); wanted.resolve(); },
  }, { highWaterMark: 0 });
  const writable = new WritableStream({
    start(c) { sink = c; },
    async write(chunk) {
      await wanted.promise;
      wanted = Promise.withResolvers();
      try { source.enqueue(structuredClone(chunk)); } catch (e) { source.error(e); throw e; }
    },
    close() { process.nextTick(() => source.close()); }, // by then the pipe has let go of the original
    abort(reason) { source.error(structuredClone(reason)); },
  });
  return { readable, writable };
}
function transferReadable(stream) {
  refuseLocked(stream, 'ReadableStream');
  const { readable, writable } = channel();
  handled(stream.pipeTo(writable));
  return readable;
}
function transferWritable(stream) {
  refuseLocked(stream, 'WritableStream');
  const { readable, writable } = channel();
  handled(readable.pipeTo(stream));
  return writable;
}
function transferTransform(stream) {
  const { TransformStream } = require('internal/webstreams/transform');
  const { readableState } = require('internal/webstreams/readable'), { writableState } = require('internal/webstreams/writable');
  refuseLocked(stream.writable, 'WritableStream');
  return new TransformStream(INTERNAL, readableState(transferReadable(stream.readable)), writableState(transferWritable(stream.writable)));
}
module.exports = { transferReadable, transferWritable, transferTransform };
