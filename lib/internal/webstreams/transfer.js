'use strict';
// Moving a stream to another thread, or into a structured clone. The original stays here, locked
// by a pipe to or from one end of a message channel; a new stream wraps the other end. Messages
// are { type, value }: 'pull', 'chunk', 'close' or 'error'.
const { handled, INTERNAL } = require('internal/webstreams/util');
const R = require('internal/webstreams/readable'), W = require('internal/webstreams/writable');

/** Reports `value` to the other side, or why it cannot be sent, and hangs up. */
function sendError(port, value) {
  try { port.postMessage({ type: 'error', value }); } catch (error) { port.postMessage({ type: 'error', value: error }); throw error; } finally { port.close(); }
}
/** Listens without keeping the process alive; the far side does so once it is used (nodejs/node#44985). */
function listen(port, far, on, fail) {
  port.onmessage = ({ data: { type, value } }) => { on[type]?.(value); };
  port.onmessageerror = () => {
    const error = new DOMException('Internal transferred ReadableStream error', 'DataCloneError');
    port.postMessage({ type: 'error', value: error });
    fail(error);
    port.close();
  };
  port.unref();
  return () => { if (far) { far = false; port.ref(); } };
}
/** A readable stream of what arrives at `port`. */
function readableFrom(port, far) {
  let c;
  const fail = (error) => { c.error(error); };
  const used = listen(port, far, {
    chunk(value) { c.enqueue(value); },
    close() { c.close(); port.close(); },
    error(value) { fail(value); port.close(); },
  }, fail);
  return new R.ReadableStream({
    start(controller) { c = controller; },
    pull() { used(); port.postMessage({ type: 'pull' }); },
    cancel(reason) { sendError(port, reason); },
  }, { highWaterMark: 0 });
}
/** A writable stream that sends to `port`, one chunk per 'pull'. */
function writableTo(port, far) {
  let c, wanted = Promise.withResolvers();
  const fail = (error) => { c.error(error); wanted.resolve(); };
  const used = listen(port, far, { pull() { wanted.resolve(); }, error: fail }, fail);
  return new W.WritableStream({
    start(controller) { c = controller; },
    async write(value) {
      used();
      await wanted.promise;
      wanted = Promise.withResolvers();
      try { port.postMessage({ type: 'chunk', value }); } catch (error) { sendError(port, error); throw error; }
    },
    close() { port.postMessage({ type: 'close' }); port.close(); },
    abort(reason) { sendError(port, reason); },
  });
}

const channels = new WeakMap();
/** What travels along with a stream: its port. */
function open(stream) {
  const { port1, port2 } = new (require('internal/worker/messaging').MessageChannel)();
  channels.set(stream, [port1, port2]);
  return [port2];
}
function send(stream, name, pipe) {
  const [near, port] = channels.get(stream);
  channels.delete(stream);
  if (stream.locked) { near.close(); throw new DOMException(`Cannot transfer a locked ${name}`, 'DataCloneError'); }
  handled(pipe(near));
  return { data: { port }, deserializeInfo: `internal/webstreams/transfer:${name}` };
}
// what a message makes before it knows the contents
function ReadableStream() { return new R.ReadableStream(INTERNAL); }
ReadableStream.prototype = R.ReadableStream.prototype;
function WritableStream() { return new W.WritableStream(INTERNAL); }
WritableStream.prototype = W.WritableStream.prototype;
function TransformStream() { return new (require('internal/webstreams/transform').TransformStream)(INTERNAL); }
TransformStream.prototype = require('internal/webstreams/transform').TransformStream.prototype;

module.exports = {
  open, ReadableStream, WritableStream, TransformStream,
  sendReadable: (stream) => send(stream, 'ReadableStream', (port) => stream.pipeTo(writableTo(port, false))),
  sendWritable: (stream) => send(stream, 'WritableStream', (port) => readableFrom(port, false).pipeTo(stream)),
  receiveReadable: (port) => readableFrom(port, true),
  receiveWritable: (port) => writableTo(port, true),
};
