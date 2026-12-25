'use strict';
const { AbortError, codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors');
const { isNodeStream, isWebStream, kControllerErrorFunction } = require('internal/streams/utils');
const { eos } = require('internal/streams/end-of-stream');
const { validateAbortSignal } = require('internal/validators');
function attach(signal, stream) {
  if (typeof signal !== 'object' || signal === null || !('aborted' in signal)) return stream;
  const onAbort = isNodeStream(stream) ? () => stream.destroy(new AbortError(undefined, { cause: signal.reason })) : () => stream[kControllerErrorFunction](new AbortError(undefined, { cause: signal.reason }));
  if (signal.aborted) onAbort();
  else { const d = require('events').addAbortListener(signal, onAbort); eos(stream, d[Symbol.dispose]); }
  return stream;
}
module.exports = {
  addAbortSignal: (signal, stream) => attach(signal, stream),
  addAbortSignalChecked(signal, stream) {
    if (typeof signal !== 'object' || signal === null || !('aborted' in signal)) { validateAbortSignal(signal, 'signal'); throw new ERR_INVALID_ARG_TYPE('signal', 'AbortSignal', signal); }
    if (!isNodeStream(stream) && !isWebStream(stream)) throw new ERR_INVALID_ARG_TYPE('stream', ['ReadableStream', 'WritableStream', 'Stream'], stream);
    return attach(signal, stream);
  },
};
