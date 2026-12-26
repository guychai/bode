'use strict';
// Node's names for modules that are laid out differently here. Its tests require them with --expose-internals.
const merge = (...parts) => Object.assign({}, ...parts);
module.exports = {
  __proto__: null,
  'internal/assert/myers_diff': () => require('internal/diff'),
  'internal/async_context_frame': () => require('internal/async_context').AsyncContextFrame,
  'internal/data_url': () => merge(require('internal/data_url'), {
    dataURLProcessor(url) {
      const r = require('internal/data_url').parseDataURL(url);
      return r === null ? 'failure' : { mimeType: r.type, body: new Uint8Array(r.body) };
    },
  }),
  'internal/dgram': () => merge(require('internal/dgram'), { kStateSymbol: require('dgram').kState }),
  'internal/fs/utils': () => { const u = require('internal/fs_utils'); return merge(u, { validateRmOptionsSync: (...args) => u.validateRmOptions(...args).options }); },
  'internal/streams/add-abort-signal': () => ({ addAbortSignalNoValidate: require('internal/streams/add-abort-signal').addAbortSignal }),
  'internal/repl': () => ({ __proto__: require('repl'), createInternalRepl: require('internal/repl/cli').createRepl }),
  'internal/repl/highlight': () => require('internal/repl/tokens'),
  'internal/socketaddress': () => require('internal/blocklist'),
  'internal/source_map/source_map': () => require('internal/source_map'),
  'internal/streams/end-of-stream': () => { const e = require('internal/streams/end-of-stream'); return merge(e, { kEosNodeSynchronousCallback: e.kSynchronousCallback }); },
  'internal/util/debuglog': () => require('internal/console'),
  'internal/util/inspect': () => require('internal/inspect'),
};
