'use strict';
const { codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors');
const { validateBoolean } = require('internal/validators');
const { ByteLengthQueuingStrategy, CountQueuingStrategy } = require('internal/webstreams/util');
const { isReadableStream, ...R } = require('internal/webstreams/readable');
const { WritableStream, WritableStreamDefaultWriter, WritableStreamDefaultController } = require('internal/webstreams/writable');
const { TransformStream, TransformStreamDefaultController } = require('internal/webstreams/transform');
const { TextEncoderStream, TextDecoderStream } = require('internal/webstreams/encoding');
const { CompressionStream, DecompressionStream } = require('internal/webstreams/compression');

/** Like stream.tee(); the second branch may get structured clones of the chunks. */
function ReadableStreamTee(stream, cloneForBranch2 = false) {
  if (!isReadableStream(stream)) throw new ERR_INVALID_ARG_TYPE('stream', 'ReadableStream', stream);
  validateBoolean(cloneForBranch2, 'cloneForBranch2');
  return R.tee(R.readableState(stream), cloneForBranch2);
}
module.exports = {
  ReadableStream: R.ReadableStream, ReadableStreamTee, ReadableStreamDefaultReader: R.ReadableStreamDefaultReader, ReadableStreamBYOBReader: R.ReadableStreamBYOBReader,
  ReadableStreamBYOBRequest: R.ReadableStreamBYOBRequest, ReadableByteStreamController: R.ReadableByteStreamController, ReadableStreamDefaultController: R.ReadableStreamDefaultController,
  TransformStream, TransformStreamDefaultController, WritableStream, WritableStreamDefaultWriter, WritableStreamDefaultController,
  ByteLengthQueuingStrategy, CountQueuingStrategy, TextEncoderStream, TextDecoderStream, CompressionStream, DecompressionStream,
};
