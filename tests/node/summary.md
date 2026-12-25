# Node's own tests

Suites: parallel, sequential, es-module, test-runner, async-hooks, trace_events, module-hooks, client-proxy, report of Node v26.15.1. Written by `tools/nodetest.mjs --save`.

**3551 / 3952 passed.** 1308 tests skipped themselves (mostly for lack of OpenSSL or Intl) and 797 test Node's internals, V8 flags or modules bode does not aim for; neither is counted.

| Area | Passed | Run | Skipped themselves | Not applicable |
| --- | ---: | ---: | ---: | ---: |
| http | 410 | 417 | 8 | 14 |
| fs | 356 | 361 | 11 | 29 |
| es-module | 213 | 242 | 0 | 9 |
| stream | 228 | 230 | 1 | 9 |
| net | 167 | 172 | 2 | 7 |
| worker | 121 | 139 | 6 | 10 |
| vfs | 106 | 114 | 2 | 11 |
| module-hooks | 109 | 113 | 0 | 0 |
| child | 109 | 111 | 2 | 9 |
| vm | 101 | 103 | 0 | 1 |
| zlib | 75 | 96 | 1 | 3 |
| process | 87 | 93 | 7 | 5 |
| test-runner | 52 | 91 | 20 | 0 |
| cluster | 85 | 85 | 1 | 2 |
| repl | 84 | 85 | 7 | 17 |
| runner | 34 | 78 | 4 | 7 |
| dgram | 75 | 75 | 0 | 9 |
| async-hooks | 68 | 73 | 8 | 13 |
| buffer | 60 | 64 | 3 | 11 |
| whatwg | 58 | 59 | 6 | 17 |
| permission | 51 | 54 | 19 | 11 |
| diagnostics | 52 | 52 | 20 | 0 |
| async | 48 | 49 | 2 | 6 |
| domain | 48 | 48 | 1 | 1 |
| timers | 47 | 47 | 0 | 14 |
| client-proxy | 37 | 43 | 32 | 0 |
| module | 33 | 33 | 2 | 3 |
| dns | 31 | 31 | 0 | 1 |
| perf | 27 | 29 | 0 | 5 |
| stream2 | 28 | 29 | 0 | 0 |
| bench | 28 | 28 | 0 | 0 |
| event | 28 | 28 | 0 | 0 |
| snapshot | 1 | 27 | 2 | 0 |
| util | 21 | 25 | 1 | 13 |
| require | 24 | 24 | 1 | 0 |
| compile | 6 | 23 | 1 | 0 |
| cli | 16 | 22 | 1 | 0 |
| console | 21 | 21 | 0 | 1 |
| report | 3 | 21 | 0 | 0 |
| promise | 18 | 20 | 0 | 0 |
| v8 | 14 | 19 | 4 | 1 |
| fastutf8stream | 17 | 17 | 0 | 0 |
| path | 16 | 16 | 1 | 0 |
| readline | 16 | 16 | 0 | 6 |
| trace_events | 14 | 16 | 1 | 0 |
| trace | 11 | 15 | 1 | 2 |
| url | 14 | 14 | 0 | 1 |
| webstreams | 14 | 14 | 0 | 2 |
| assert | 7 | 13 | 0 | 1 |
| performance | 11 | 13 | 0 | 2 |
| common | 4 | 11 | 2 | 0 |
| pipe | 10 | 11 | 0 | 0 |
| stdin | 11 | 11 | 0 | 0 |
| next | 10 | 10 | 0 | 0 |
| shadow | 0 | 10 | 0 | 0 |
| file | 8 | 8 | 0 | 0 |
| watch | 0 | 8 | 1 | 3 |
| os | 6 | 7 | 0 | 2 |
| source | 7 | 7 | 1 | 2 |
| stdout | 6 | 7 | 0 | 0 |
| webworker | 0 | 7 | 1 | 0 |
| events | 6 | 6 | 0 | 3 |
| global | 6 | 6 | 1 | 2 |
| node | 0 | 6 | 0 | 0 |
| gc | 5 | 5 | 1 | 0 |
| heapdump | 1 | 5 | 0 | 0 |
| listen | 5 | 5 | 0 | 0 |
| querystring | 5 | 5 | 0 | 0 |
| readable | 5 | 5 | 0 | 0 |
| stdio | 5 | 5 | 0 | 0 |
