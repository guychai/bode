'use strict';
const { pipeline } = require('internal/streams/pipeline');
const Duplex = require('internal/streams/duplex');
const { destroyer } = require('internal/streams/destroy');
const { isNodeStream, isReadable, isWritable, isWebStream, isTransformStream, isReadableStream, isWritableStream } = require('internal/streams/utils');
const { AbortError, codes: { ERR_INVALID_ARG_VALUE, ERR_MISSING_ARGS } } = require('internal/errors');
const { eos } = require('internal/streams/end-of-stream');

const canRead = (s) => isReadable(s) || isReadableStream(s) || isTransformStream(s);
const canWrite = (s) => isWritable(s) || isWritableStream(s) || isTransformStream(s);

/** One Duplex that writes to the first stream of a pipeline and reads from its last. */
module.exports = function compose(...streams) {
  if (streams.length === 0) throw new ERR_MISSING_ARGS('streams');
  if (streams.length === 1) return Duplex.from(streams[0]);
  const orig = [...streams];
  if (typeof streams[0] === 'function') streams[0] = Duplex.from(streams[0]);
  if (typeof streams.at(-1) === 'function') streams[streams.length - 1] = Duplex.from(streams.at(-1));
  for (let n = 0; n < streams.length; ++n) {
    if (!isNodeStream(streams[n]) && !isWebStream(streams[n])) continue;
    if (n < streams.length - 1 && !canRead(streams[n])) throw new ERR_INVALID_ARG_VALUE(`streams[${n}]`, orig[n], 'must be readable');
    if (n > 0 && !canWrite(streams[n])) throw new ERR_INVALID_ARG_VALUE(`streams[${n}]`, orig[n], 'must be writable');
  }
  let ondrain, onfinish, onclose, d;
  const head = streams[0];
  const tail = pipeline(streams, (err) => { const cb = onclose; onclose = null; if (cb) cb(err); else if (err) d.destroy(err); else if (!readable && !writable) d.destroy(); });
  const writable = !!canWrite(head), readable = !!canRead(tail);
  d = new Duplex({ writableObjectMode: !!head?.writableObjectMode, readableObjectMode: !!tail?.readableObjectMode, writable, readable });
  if (writable) {
    if (isNodeStream(head)) {
      d._write = (chunk, encoding, callback) => { if (head.write(chunk, encoding)) callback(); else ondrain = callback; };
      d._final = (callback) => { head.end(); onfinish = callback; };
      head.on('drain', () => { if (ondrain) { const cb = ondrain; ondrain = null; cb(); } });
    } else {
      const writer = (isTransformStream(head) ? head.writable : head).getWriter();
      d._write = async (chunk, encoding, callback) => { try { await writer.ready; writer.write(chunk).catch(() => {}); callback(); } catch (err) { callback(err); } };
      d._final = async (callback) => { try { await writer.ready; writer.close().catch(() => {}); onfinish = callback; } catch (err) { callback(err); } };
    }
    eos(isTransformStream(tail) ? tail.readable : tail, () => { if (onfinish) { const cb = onfinish; onfinish = null; cb(); } });
  }
  if (readable) {
    if (isNodeStream(tail)) {
      d._read = () => { tail.resume(); };
      tail.on('data', (chunk) => { if (!d.push(chunk)) tail.pause(); });
      tail.on('end', () => d.push(null));
      tail.on('error', (err) => { if (!d.destroyed) d.destroy(err); });
    } else {
      const reader = (isTransformStream(tail) ? tail.readable : tail).getReader();
      d._read = async () => {
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) { d.push(null); return; }
            if (!d.push(value)) return;
          }
        } catch { /* reported by the pipeline */ }
      };
    }
  }
  d._destroy = (err, callback) => {
    if (!err && onclose !== null) err = new AbortError();
    ondrain = null; onfinish = null;
    if (isNodeStream(tail)) destroyer(tail, err);
    if (onclose === null) callback(err); else onclose = callback;
  };
  return d;
};
