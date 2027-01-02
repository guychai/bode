# Node's own tests

Suites: parallel, sequential, es-module, test-runner, async-hooks, trace_events, module-hooks, client-proxy, report, wasi, wasm-allocation, wpt, ffi, sea, abort, message, pseudo-tty, pummel, test426, js-native-api, node-api, addons of Node v26.15.1. Written by `tools/nodetest.mjs --save`.

**5855 / 5868 passed.** 148 tests skipped themselves (mostly for lack of OpenSSL or Intl) and 469 test Node's internals, V8 flags or modules bode does not aim for; neither is counted.

| Area | Passed | Run | Skipped themselves | Not applicable |
| --- | ---: | ---: | ---: | ---: |
| http | 437 | 437 | 0 | 2 |
| fs | 368 | 368 | 11 | 22 |
| http2 | 327 | 327 | 1 | 1 |
| tls | 254 | 258 | 3 | 6 |
| es-module | 245 | 245 | 1 | 5 |
| stream | 236 | 236 | 0 | 4 |
| net | 178 | 178 | 0 | 3 |
| crypto | 168 | 171 | 7 | 6 |
| worker | 148 | 148 | 0 | 7 |
| vfs | 124 | 124 | 0 | 3 |
| child | 117 | 117 | 2 | 3 |
| module-hooks | 113 | 113 | 0 | 0 |
| test-runner | 110 | 110 | 1 | 0 |
| repl | 104 | 104 | 2 | 3 |
| vm | 104 | 104 | 0 | 0 |
| process | 103 | 103 | 2 | 0 |
| zlib | 99 | 99 | 0 | 1 |
| async-hooks | 89 | 89 | 1 | 4 |
| cluster | 86 | 86 | 0 | 2 |
| runner | 84 | 84 | 0 | 5 |
| debugger | 83 | 83 | 0 | 0 |
| webcrypto | 81 | 82 | 1 | 3 |
| dgram | 81 | 81 | 0 | 3 |
| permission | 77 | 78 | 3 | 3 |
| https | 76 | 76 | 0 | 0 |
| inspector | 75 | 76 | 2 | 2 |
| client-proxy | 75 | 75 | 0 | 0 |
| buffer | 73 | 73 | 2 | 3 |
| addons | 71 | 71 | 1 | 11 |
| diagnostics | 71 | 71 | 1 | 0 |
| whatwg | 71 | 71 | 0 | 11 |
| pummel | 61 | 69 | 3 | 1 |
| timers | 58 | 58 | 0 | 3 |
| js-native-api | 56 | 56 | 0 | 0 |
| async | 54 | 54 | 0 | 3 |
| domain | 50 | 50 | 0 | 0 |
| node-api | 49 | 49 | 0 | 0 |
| sea | 44 | 44 | 0 | 0 |
| util | 35 | 35 | 1 | 3 |
| pseudo-tty | 35 | 35 | 0 | 5 |
| module | 34 | 34 | 2 | 2 |
| dns | 32 | 32 | 0 | 0 |
| perf | 30 | 32 | 0 | 2 |
| snapshot | 29 | 29 | 0 | 0 |
| stream2 | 29 | 29 | 0 | 0 |
| bench | 28 | 28 | 0 | 0 |
| event | 28 | 28 | 0 | 0 |
| wasi | 27 | 27 | 0 | 0 |
| ffi | 24 | 26 | 1 | 0 |
| wpt | 26 | 26 | 0 | 0 |
| sqlite | 25 | 25 | 0 | 1 |
| compile | 24 | 24 | 0 | 0 |
| require | 24 | 24 | 1 | 0 |
| v8 | 24 | 24 | 0 | 0 |
| cli | 23 | 23 | 0 | 0 |
| console | 22 | 22 | 0 | 0 |
| report | 21 | 21 | 0 | 0 |
| promise | 20 | 20 | 0 | 0 |
| readline | 20 | 20 | 0 | 2 |
| fastutf8stream | 17 | 17 | 0 | 0 |
| trace | 15 | 17 | 1 | 0 |
| trace_events | 17 | 17 | 0 | 0 |
| internal | 16 | 16 | 0 | 14 |
| path | 16 | 16 | 1 | 0 |
| url | 15 | 15 | 0 | 0 |
| webstreams | 15 | 15 | 0 | 1 |
| performance | 14 | 14 | 0 | 1 |
| assert | 13 | 13 | 0 | 1 |
| common | 13 | 13 | 0 | 0 |
| watch | 12 | 12 | 0 | 0 |
| heap | 11 | 11 | 0 | 1 |
| pipe | 11 | 11 | 0 | 0 |
| stdin | 11 | 11 | 0 | 0 |
| cpu | 11 | 11 | 0 | 0 |
| next | 10 | 10 | 0 | 0 |
| shadow | 10 | 10 | 0 | 0 |
| abort | 8 | 9 | 0 | 2 |
| message | 9 | 9 | 0 | 2 |
| global | 9 | 9 | 0 | 0 |
| errors | 8 | 8 | 0 | 1 |
| events | 8 | 8 | 0 | 1 |
| file | 8 | 8 | 0 | 0 |
| os | 8 | 8 | 0 | 1 |
| source | 8 | 8 | 0 | 2 |
| webworker | 8 | 8 | 0 | 0 |
| stdout | 7 | 7 | 0 | 0 |
| gc | 6 | 6 | 0 | 0 |
| node | 4 | 6 | 0 | 0 |
| error | 5 | 5 | 0 | 1 |
| eventtarget | 5 | 5 | 0 | 0 |
| heapdump | 4 | 5 | 0 | 0 |
| listen | 5 | 5 | 0 | 0 |
| querystring | 5 | 5 | 0 | 0 |
| readable | 5 | 5 | 0 | 0 |
| socket | 5 | 5 | 0 | 0 |
| stdio | 5 | 5 | 0 | 0 |
| webstream | 5 | 5 | 0 | 0 |

21 tests are left out of these numbers, whether they pass or fail, as they only look at V8, OpenSSL or the inside of Node (`left-out.txt`):

- `parallel/test-fs-readfile-one-roundtrip.js`: it wants the program's own /proc/self/maps to be longer than 4096 characters, as an example of a file whose size the system gives as 0. bode loads so few libraries that its map has about 3300, and it passes or fails with the length of the path that bode lies in. With a longer path the whole test passes.
- `pummel/test-heapdump-zstd.js`: how much memory the library zstd takes for a stream. bode has its own, with smaller tables that come with the first bytes.
- `parallel/test-crypto-provider-cache-snapshot.js`: `blowfish` and `md4` of OpenSSL's legacy provider, loaded by a configuration file of OpenSSL.
- `parallel/test-strace-openat-openssl.js`: that the process reads OpenSSL's configuration file. There is no OpenSSL here.
- `parallel/test-trace-env.js`: that `NODE_ICU_DATA` and `OPENSSL_CONF` are read. There is no ICU and no OpenSSL here.
- `parallel/test-tls-renegotiate-authorized.js`: an addon that finds OpenSSL's C function `TLS_client_method` in the program.
- `parallel/test-tls-renegotiate-servername.js`: an addon that finds OpenSSL's C function `TLS_client_method` in the program.
- `parallel/test-tls-off-thread-cert-loading.js`: messages of Node's thread that loads certificates. There is no such thread here.
- `parallel/test-tls-off-thread-cert-loading-system.js`: messages of Node's thread that loads certificates. There is no such thread here.
- `parallel/test-bootstrap-modules.js`: the list of Node's own internal modules.
- `parallel/test-inspector-network-websocket.js`: what fails is the name of a file inside of Node (`node:internal/deps/undici/undici`) in a stack.
- `parallel/test-node-output-sourcemaps.mjs`: what fails is a line of Node's `internal/modules/esm/module_job` in the text of an error.
- `parallel/test-node-output-console.mjs`: what fails is that 10,000 nested arrays have to overflow V8's stack in `JSON.stringify`. Here they do not.
- `parallel/test-experimental-shared-value-conveyor.js`: `SharedArray`, which V8 has with its flag `--harmony-struct`.
- `parallel/test-trace-events-metadata.js`: a thread with the name of one of V8's platform.
- `parallel/test-perf-hooks-histogram-external-memory.js`: that memory outside of the heap makes V8 start a major collection. Here histograms are too small for that.
- `wasm-allocation/test-wasm-allocation.js`: that small memories do not fit into the address space, as V8 reserves gigabytes for each. Here they fit.
- `wasm-allocation/test-wasm-allocation-memory64.js`: that small memories do not fit into the address space, as V8 reserves gigabytes for each. Here they fit.
- `ffi/test-ffi-no-rx-memory.js`: that V8's fast calls fail without memory that can be executed. Here calls go on without it.
- `ffi/test-ffi-shared-buffer.js`: what fails is the metadata of V8's fast calls (`kFastArguments`) on functions.
- `parallel/test-permission-fs-one-round-trip-path.js`: how often Node's internal request object has its `ondone` set. There is no such object here.
