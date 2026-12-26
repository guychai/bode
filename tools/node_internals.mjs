// Which of Node's internals exist in bode too. Tests that reach into others are about how Node is built, and are not counted
// (tools/nodetest.mjs); `nodetest --internals` runs those to see whether more of them could be.

/** Members of internal modules and bindings that mean the same here. `any`: all of them, `*`: the module as a whole. */
const HERE = {
  'binding buffer': '* arrayBufferAlignedOffset',
  'binding cares_wrap': 'any',
  'binding constants': 'any',
  'binding ffi': 'any',
  'binding http2': 'Http2Session Http2Stream constants nghttp2ErrorString optionsBuffer',
  'binding inspector': 'isEnabled registerAsyncHook',
  'binding internal_only_v8': '*',
  'binding js_stream': 'JSStream',
  'binding tcp_wrap': 'TCP constants',
  'binding timers': '* getLibuvNow',
  'binding trace_events': 'any',
  'binding util': 'getProxyDetails isInsideNodeModules',
  'binding uv': 'any',
  'internal/async_context_frame': 'current',
  'internal/async_hooks': '* emitAfter emitBefore emitDestroy emitInit enabledHooksExist newAsyncId symbols',
  'internal/buffer': 'utf8Write',
  'internal/child_process': 'ChildProcess spawnSync',
  'internal/crypto/keys': 'any',
  'internal/crypto/util': 'any',
  'internal/crypto/webcrypto': 'Crypto CryptoKey SubtleCrypto',
  'internal/crypto/webidl': 'any',
  'internal/crypto/x509': 'any',
  'internal/data_url': 'dataURLProcessor',
  'internal/debugger/inspect_helpers': 'launchChildProcess waitForDebugger',
  'internal/debugger/inspect_probe': 'ProbeInspectorSession',
  'internal/debugger/inspect_repl': '*',
  'internal/dgram': 'kStateSymbol',
  'internal/error_serdes': 'deserializeError serializeError',
  'internal/errors': '* AbortError DNSException E SystemError aggregateTwoErrors codes kIsNodeError useOriginalName',
  'internal/event_target': 'CustomEvent Event EventTarget NodeEventTarget defineEventHandler kWeakHandler',
  'internal/freelist': '*',
  'internal/fs/utils': 'BigIntStats SyncWriteStream realpathCacheKey stringToFlags validateOffsetLengthRead validateOffsetLengthWrite validateRmOptionsSync',
  'internal/fs/watchers': 'kFSWatchStart',
  'internal/histogram': 'Histogram',
  'internal/http': 'kOutHeaders',
  'internal/http/agent': 'hasPendingRead',
  'internal/http2/core': 'ServerHttp2Session',
  'internal/http2/util': 'NghttpError assertIsArray assertIsObject assertValidPseudoHeader assertWithinRange buildNgHeaderString getAuthority kSocket sessionName toHeaderObject updateOptionsBuffer',
  'internal/js_stream_socket': '*',
  'internal/modules/esm/resolve': 'defaultResolve',
  'internal/modules/run_main': 'executeUserEntryPoint',
  'internal/navigator': 'getNavigatorPlatform',
  'internal/net': 'kSetKeepAlive kSetKeepAliveInitialDelay kSetNoDelay normalizedArgsSymbol',
  'internal/options': '* generateConfigJsonSchema getOptionValue getOptionsAsFlagsFromBinding',
  'internal/process/permission': 'availableFlags',
  'internal/repl': '* close createInternalRepl write',
  'internal/socket_list': 'SocketListReceive',
  'internal/streams/add-abort-signal': 'addAbortSignalNoValidate',
  'internal/streams/end-of-stream': 'kEosNodeSynchronousCallback',
  'internal/streams/state': 'getDefaultHighWaterMark',
  'internal/test/binding': 'any',
  'internal/timers': 'TIMEOUT_MAX kTimeout setUnrefTimeout',
  'internal/tls/common': 'translatePeerCertificate',
  'internal/trace_events': 'any',
  'internal/url': 'isURL',
  'internal/util': 'WeakReference customInspectSymbol customPromisifyArgs defineLazyProperties emitExperimentalWarning encodingsMap kEmptyObject kEnumerableProperty pendingDeprecate sleep',
  'internal/util/debuglog': 'formatTime',
  'internal/util/inspect': 'getStringWidth inspect stripVTControlCharacters',
  'internal/util/inspector': 'sendInspectorCommand',
  'internal/validators': 'kValidateObjectAllowArray kValidateObjectAllowFunction kValidateObjectAllowNullable validateArray validateBoolean validateInt32 validateInteger validateLinkHeaderValue validateNumber validateObject validateOneOf validatePort validateString validateUint32',
  'internal/vfs/fd': 'getVirtualFd',
  'internal/vfs/file_handle': 'MemoryFileHandle VirtualFileHandle',
  'internal/vfs/providers/memory': 'MemoryProvider',
  'internal/vfs/router': 'getRelativePath',
  'internal/vfs/stats': 'createDirectoryStats createFileStats createSymlinkStats createZeroStats',
  'internal/watch_mode/files_watcher': '* FilesWatcher',
  'internal/webidl': 'any',
  'internal/webstreams/adapters': 'newReadableWritablePairFromDuplex newWritableStreamFromStreamWritable',
  'internal/worker/js_transferable': 'kTransfer',
};

/** The members of `name`, a module or "binding x", that a test uses; `*` when its text does not tell. */
function members(src, name) {
  const binding = name.startsWith('binding '), text = (binding ? name.slice(8) : name).replace(/[$.]/g, '\\$&');
  const call = `${binding ? 'internalBinding' : 'require'}\\(\\s*['"]${text}['"]\\s*\\)`, out = new Set();
  for (const [, to, member] of src.matchAll(new RegExp(`(?:(?:const|let|var)\\s+(\\{[^=]*\\}|[\\w$]+)\\s*=\\s*)?${call}(\\.[\\w$]+)?`, 'g'))) {
    if (member) out.add(member.slice(1));
    else if (to?.startsWith('{')) for (const part of to.slice(1, -1).replace(/\{[^}]*\}/g, '').split(',')) { const m = part.split(':')[0].trim(); if (m) out.add(m); }
    else {
      const uses = to ? [...src.matchAll(new RegExp(`(?<![\\w$.])${to.replace(/\$/g, '\\$')}\\.([\\w$]+)`, 'g'))] : [];
      for (const [, m] of uses) out.add(m);
      if (uses.length === 0) out.add('*');
    }
  }
  return out.size ? [...out] : ['*'];
}

/** The internals that `src` needs and bode does not have, as "module member". */
export function missingInternals(src) {
  const names = new Set([...src.matchAll(/\binternalBinding\(\s*([^)]*)\)/g)].map((m) => `binding ${m[1].replace(/['"]/g, '')}`));
  for (const m of src.matchAll(/(?:require\(|from\s+)['"](internal\/[^'"]+)['"]/g)) names.add(m[1]);
  // this one is only there, and only used, in debug builds
  if (/\bisDebug\b/.test(src)) names.delete('binding debug');
  return [...names].flatMap((name) => {
    const here = HERE[name]?.split(' ') ?? [];
    return here[0] === 'any' ? [] : members(src, name).filter((m) => !here.includes(m)).map((m) => `${name} ${m}`);
  });
}
