'use strict';
// node:stream/iter: streams as plain iterables of batches of bytes. Behind --experimental-stream-iter.
require('internal/util').emitExperimentalWarning('stream/iter');
const { protocols } = require('internal/streams/iter/common');
const { from, fromSync } = require('internal/streams/iter/from');
const { pull, pullSync, pipeTo, pipeToSync } = require('internal/streams/iter/pull');
const { push, duplex } = require('internal/streams/iter/push');
const { broadcast, Broadcast, share, shareSync, Share, SyncShare } = require('internal/streams/iter/multi');
const consumers = require('internal/streams/iter/consumers');
const { fromReadable, fromWritable, toReadable, toReadableSync, toWritable } = require('internal/streams/iter/classic');

const Stream = Object.freeze({ push, duplex, from, fromSync, pull, pullSync, pipeTo, pipeToSync, ...consumers, broadcast, share, shareSync, ...protocols });

module.exports = { Stream, ...Stream, Broadcast, Share, SyncShare, fromReadable, fromWritable, toReadable, toReadableSync, toWritable };
