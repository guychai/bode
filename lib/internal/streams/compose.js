'use strict';
const { pipeline } = require('internal/streams/pipeline');
const Duplex = require('internal/streams/duplex');
const { destroyer } = require('internal/streams/destroy');
const { isNodeStream, isReadable, isWritable, isWebStream } = require('internal/streams/utils');
const { AbortError, codes: { ERR_INVALID_ARG_VALUE, ERR_MISSING_ARGS } } = require('internal/errors');
const { eos } = require('internal/streams/end-of-stream');
module.exports = function compose(...streams) {
  if (streams.length === 0) throw new ERR_MISSING_ARGS('streams');
  if (streams.length === 1) return Duplex.from(streams[0]);
  const orig = [...streams];
  if (typeof streams[0] === 'function') streams[0] = Duplex.from(streams[0]);
  if (typeof streams.at(-1) === 'function') streams[streams.length - 1] = Duplex.from(streams.at(-1));
  for (let n = 0; n < streams.length; ++n) {
    if (!isNodeStream(streams[n]) && !isWebStream(streams[n])) continue;
    if (n < streams.length - 1 && !(isReadable(streams[n]) || streams[n].readable)) throw new ERR_INVALID_ARG_VALUE(`streams[${n}]`, orig[n], 'must be readable');
    if (n > 0 && !(isWritable(streams[n]) || streams[n].writable)) throw new ERR_INVALID_ARG_VALUE(`streams[${n}]`, orig[n], 'must be writable');
  }
  let ondrain, onfinish, onreadable, onclose, d;
  const head = streams[0], tail = pipeline(streams, (err) => { const cb = onclose; onclose = null; if (cb) cb(err); else if (err) d.destroy(err); else if (!readable && !writable) d.destroy(); });
  const writable = !!isWritable(head), readable = !!isReadable(tail);
  d = new Duplex({ writableObjectMode: !!head?.writableObjectMode, readableObjectMode: !!tail?.readableObjectMode, writable, readable });
  if (writable) {
    d._write = (chunk, encoding, callback) => { if (head.write(chunk, encoding)) callback(); else ondrain = callback; };
    d._final = (callback) => { head.end(); onfinish = callback; };
    head.on('drain', () => { if (ondrain) { const cb = ondrain; ondrain = null; cb(); } });
    eos(tail, () => { if (onfinish) { const cb = onfinish; onfinish = null; cb(); } });
  }
  if (readable) {
    tail.on('readable', () => { if (onreadable) { const cb = onreadable; onreadable = null; cb(); } });
    tail.on('end', () => d.push(null));
    d._read = () => { for (;;) { const buf = tail.read(); if (buf === null) { onreadable = d._read; return; } if (!d.push(buf)) return; } };
  }
  d._destroy = (err, callback) => {
    if (!err && onclose !== null) err = new AbortError();
    onreadable = null; ondrain = null; onfinish = null;
    if (onclose === null) callback(err); else { onclose = callback; if (isNodeStream(tail)) destroyer(tail, err); }
  };
  return d;
};
