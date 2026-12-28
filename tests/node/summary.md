# Node's own tests

Suites: parallel, sequential, es-module, test-runner, async-hooks, trace_events, module-hooks, client-proxy, report, wasi, wasm-allocation, wpt, ffi, sea, abort, message, pseudo-tty, pummel, test426, js-native-api, node-api, addons of Node v26.15.1. Written by `tools/nodetest.mjs --save`.

**5785 / 5859 passed.** 178 tests skipped themselves (mostly for lack of OpenSSL or Intl) and 469 test Node's internals, V8 flags or modules bode does not aim for; neither is counted.

| Area | Passed | Run | Skipped themselves | Not applicable |
| --- | ---: | ---: | ---: | ---: |
| http | 432 | 435 | 2 | 2 |
| fs | 367 | 367 | 12 | 22 |
| http2 | 327 | 327 | 1 | 1 |
| tls | 239 | 246 | 15 | 6 |
| es-module | 243 | 245 | 1 | 5 |
| stream | 236 | 236 | 0 | 4 |
| net | 175 | 178 | 0 | 3 |
| crypto | 161 | 165 | 13 | 6 |
| worker | 147 | 148 | 0 | 7 |
| vfs | 124 | 124 | 0 | 3 |
| child | 116 | 117 | 2 | 3 |
| module-hooks | 113 | 113 | 0 | 0 |
| test-runner | 107 | 107 | 4 | 0 |
| repl | 103 | 104 | 2 | 3 |
| vm | 104 | 104 | 0 | 0 |
| process | 101 | 103 | 2 | 0 |
| zlib | 99 | 99 | 0 | 1 |
| async-hooks | 89 | 89 | 1 | 4 |
| cluster | 86 | 86 | 0 | 2 |
| runner | 84 | 84 | 0 | 5 |
| debugger | 83 | 83 | 0 | 0 |
| webcrypto | 81 | 82 | 1 | 3 |
| dgram | 81 | 81 | 0 | 3 |
| permission | 77 | 78 | 3 | 3 |
| inspector | 75 | 76 | 2 | 2 |
| client-proxy | 75 | 75 | 0 | 0 |
| https | 75 | 75 | 1 | 0 |
| addons | 69 | 71 | 1 | 11 |
| diagnostics | 71 | 71 | 1 | 0 |
| whatwg | 71 | 71 | 0 | 11 |
| buffer | 70 | 70 | 5 | 3 |
| pummel | 52 | 67 | 5 | 1 |
| timers | 58 | 58 | 0 | 3 |
| js-native-api | 56 | 56 | 0 | 0 |
| async | 54 | 54 | 0 | 3 |
| domain | 50 | 50 | 0 | 0 |
| node-api | 47 | 49 | 0 | 0 |
| sea | 44 | 44 | 0 | 0 |
| util | 35 | 35 | 1 | 3 |
| pseudo-tty | 35 | 35 | 0 | 5 |
| module | 34 | 34 | 2 | 2 |
| dns | 32 | 32 | 0 | 0 |
| perf | 30 | 32 | 0 | 2 |
| snapshot | 28 | 29 | 0 | 0 |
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
| report | 20 | 21 | 0 | 0 |
| promise | 20 | 20 | 0 | 0 |
| readline | 20 | 20 | 0 | 2 |
| fastutf8stream | 17 | 17 | 0 | 0 |
| trace | 14 | 17 | 1 | 0 |
| trace_events | 17 | 17 | 0 | 0 |
| internal | 15 | 16 | 0 | 14 |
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
| node | 3 | 6 | 0 | 0 |
| error | 5 | 5 | 0 | 1 |
| eventtarget | 5 | 5 | 0 | 0 |
| heapdump | 4 | 5 | 0 | 0 |
| listen | 5 | 5 | 0 | 0 |
| querystring | 5 | 5 | 0 | 0 |
| readable | 5 | 5 | 0 | 0 |
| socket | 5 | 5 | 0 | 0 |
| stdio | 5 | 5 | 0 | 0 |
| webstream | 5 | 5 | 0 | 0 |

Tests that say nothing about bode, whether they pass or fail (`left-out.txt`), and are not counted as passed:

- `parallel/test-fs-readfile-one-roundtrip.js`: it wants the program's own /proc/self/maps to be longer than 4096 characters, as an example of a file whose size the system gives as 0. bode loads so few libraries that its map has about 3300, and it passes or fails with the length of the path that bode lies in. With a longer path the whole test passes.
