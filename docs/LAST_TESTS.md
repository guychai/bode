# Node's tests that still fail

Of the 5890 files of Node's own suite these are not in `tests/node/passing.txt`, on 2026-12-31. **Open** can be repaired in bode. **Decision** needs one of the owner of
the project. **Not bode** asks for V8, OpenSSL, ICU or Node's own source files, at the line that is named.

| Test | What it wants, and why it fails | |
|---|---|---|
| `abort/test-addon-uv-handle-leak` | a report of libuv's open handles, and an abort, when a worker ends while an addon still has some | Open |
| `parallel/test-process-versions` | `:47` no key `bode` in `process.versions` | Decision: it could stay readable, but no longer be listed |
| `pummel/test-heapdump-zstd` | `:52` more than 1 MB for a stream of zstd that eleven bytes were written to, and `:29` more than 1 KB before. bode's tables are smaller and come with the first bytes | Not bode: the library zstd |
| `pummel/test-heapdump-dns`, `-fs-promise`, `-http2`, `-inspector`, `-secure-context`, `-tls`, `-urlpattern`, `parallel/test-heapdump-fs-mkdir-recursive`, `sequential/test-perf-hooks-histogram-heapdump` | heap snapshots with nodes for C++ objects of Node or its libraries (`NodeAresTask::List`, `FSReqPromise`, `nghttp2_memory`, `InspectorSession`, `ctx`, `NodeBIO`, `ada::url_pattern`, `FSContinuationData`, histogram chunks). In bode these are JavaScript objects, which the snapshot shows as such | Decision: list them under Node's names, although there are no such objects? |
| `parallel/test-crypto-digest-cache-fips` `:75`, `test-crypto-no-algorithm` `:19`, `test-webcrypto-supports-fips` `:125` | `setFips(1)` succeeds. bode is no validated module and refuses to say that it is one | Decision |
| `parallel/test-crypto-provider-cache-snapshot` | `blowfish` and `md4` of OpenSSL's legacy provider, loaded by a configuration file while the snapshot is built and gone afterwards | Not bode: OpenSSL |
| `parallel/test-strace-openat-openssl` | the process reads `/etc/ssl/openssl.cnf` | Not bode: OpenSSL |
| `parallel/test-trace-env` | reads of `NODE_ICU_DATA` and `OPENSSL_CONF` are traced; nothing here reads them | Not bode: ICU, OpenSSL |
| `parallel/test-tls-renegotiate-authorized` `:28`, `-servername` `:51` | an addon finds `TLS_client_method` with `dlsym` in the program | Not bode: OpenSSL's C interface |
| `parallel/test-tls-off-thread-cert-loading` `:39`, `-system` `:41` | the text "Started loading … certificates off-thread" with `NODE_DEBUG_NATIVE=crypto`. There is no such thread | Not bode |
| `parallel/test-bootstrap-modules` | the list of Node's own internal modules at the start | Not bode: Node's sources |
| `parallel/test-inspector-network-websocket` `:51` | the first frame of a request is in `node:internal/deps/undici/undici`. The frames are there, the file is not | Not bode: Node's sources |
| `parallel/test-node-output-sourcemaps` | a line of Node's `internal/modules/esm/module_job` in the text of an error | Not bode: Node's sources |
| `parallel/test-node-output-console` | `JSON.stringify` of 10,000 nested arrays overflows the stack. In bode it succeeds | Not bode: V8's stack |
| `parallel/test-experimental-shared-value-conveyor` | `SharedArray`, of V8's `--harmony-struct` | Not bode: V8 |
| `parallel/test-trace-events-metadata` | a thread named `PlatformWorkerThread` | Not bode: V8's platform |
| `parallel/test-perf-hooks-histogram-external-memory` | 800 histograms are so large outside of the heap that V8 starts a major collection. They are small here | Not bode: V8 |
| `wasm-allocation/test-wasm-allocation`, `-memory64` | 30 small memories do not fit into the address space that the test allows, as V8 reserves gigabytes for each. Here they fit | Not bode: V8 |
| `ffi/test-ffi-no-rx-memory` | `getFunction` fails where no executable memory is to be had, as V8's fast calls need it. bode goes on without | Not bode: V8 |
| `ffi/test-ffi-shared-buffer` `:488` | the metadata of V8's fast calls (`kFastArguments`) on functions | Not bode: V8 |
| `parallel/test-permission-fs-one-round-trip-path` | that Node's internal request object has its `ondone` set exactly once, as a sign that a path cannot be swapped after its check. There is no such object; bode reads the path once, too | Not bode: Node's sources |

Those marked "Not bode" are candidates for `tests/node/left-out.txt`; only the owner of the project adds to it.
