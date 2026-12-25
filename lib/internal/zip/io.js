'use strict';
// What ZIP archives do with files and with compression comes in two kinds, with callbacks and without. It is
// written once, as generators that yield whatever may have to be waited for; `sync` and `async` hold the
// operations, and run() drives a generator to its end.
const { codes: { ERR_INVALID_STATE, ERR_ZIP_INVALID_ARCHIVE } } = require('internal/errors');
const fs = require('fs');
const zlib = require('zlib');

const promised = (fn) => (...args) => new Promise((resolve, reject) => { fn(...args, (err, value) => { if (err) reject(err); else resolve(value); }); });
const sync = {
  open: (...a) => fs.openSync(...a), close: (...a) => fs.closeSync(...a), stat: (...a) => fs.fstatSync(...a), truncate: (...a) => fs.ftruncateSync(...a),
  read: (...a) => fs.readSync(...a), write: (...a) => fs.writeSync(...a),
  deflate: (...a) => zlib.deflateRawSync(...a), inflate: (...a) => zlib.inflateRawSync(...a), zstd: (...a) => zlib.zstdCompressSync(...a), unzstd: (...a) => zlib.zstdDecompressSync(...a),
  chunks: (entry) => entry[Symbol.iterator](),
  run(steps) {
    let r = steps.next();
    while (!r.done) r = steps.next(r.value);
    return r.value;
  },
};
const async = {
  open: promised((...a) => fs.open(...a)), close: promised((...a) => fs.close(...a)), stat: promised((...a) => fs.fstat(...a)), truncate: promised((...a) => fs.ftruncate(...a)),
  read: promised((...a) => fs.read(...a)), write: promised((...a) => fs.write(...a)),
  deflate: promised((...a) => zlib.deflateRaw(...a)), inflate: promised((...a) => zlib.inflateRaw(...a)), zstd: promised((...a) => zlib.zstdCompress(...a)), unzstd: promised((...a) => zlib.zstdDecompress(...a)),
  chunks: (entry) => entry[Symbol.asyncIterator](),
  async run(steps) {
    let r = steps.next();
    while (!r.done) {
      let value;
      try { value = await r.value; } catch (e) { r = steps.throw(e); continue; }
      r = steps.next(value);
    }
    return r.value;
  },
};

/** Fills `buffer` from the file. `live()` gives the descriptor, or throws once the file is closed. */
function* readFully(io, live, buffer, position) {
  live();
  for (let done = 0; done < buffer.length;) {
    const n = yield io.read(live(), buffer, done, buffer.length - done, position + done);
    if (n <= 0) throw new ERR_ZIP_INVALID_ARCHIVE('unexpected end of file');
    done += n;
  }
  return buffer;
}
function* writeFully(io, fd, buffer, position) {
  for (let done = 0; done < buffer.length;) {
    const n = yield io.write(fd, buffer, done, buffer.length - done, position + done);
    if (n <= 0) throw new ERR_INVALID_STATE('a write to the archive made no progress');
    done += n;
  }
}
module.exports = { sync, async, promised, readFully, writeFully };
