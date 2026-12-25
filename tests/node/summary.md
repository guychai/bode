# Node's own tests

Suites: parallel, sequential, es-module, test-runner, async-hooks of Node v26.15.1. Written by `tools/nodetest.mjs --save`.

**1605 / 3645 passed.** 1245 tests skipped themselves (mostly for lack of OpenSSL or Intl) and 847 test Node's internals, V8 flags or modules bode does not aim for; neither is counted.

| Area | Passed | Run | Skipped themselves | Not applicable |
| --- | ---: | ---: | ---: | ---: |
| http | 0 | 417 | 7 | 15 |
| fs | 253 | 358 | 11 | 32 |
| es-module | 115 | 233 | 3 | 15 |
| stream | 134 | 230 | 1 | 9 |
| net | 118 | 171 | 2 | 8 |
| worker | 115 | 138 | 6 | 11 |
| vfs | 0 | 115 | 0 | 12 |
| child | 84 | 111 | 2 | 9 |
| vm | 100 | 104 | 0 | 0 |
| zlib | 0 | 96 | 1 | 3 |
| process | 56 | 93 | 7 | 5 |
| test-runner | 52 | 91 | 17 | 3 |
| repl | 3 | 89 | 3 | 17 |
| cluster | 2 | 85 | 1 | 2 |
| runner | 32 | 78 | 3 | 8 |
| dgram | 0 | 73 | 0 | 11 |
| buffer | 58 | 64 | 3 | 11 |
| whatwg | 34 | 58 | 6 | 18 |
| permission | 2 | 53 | 18 | 13 |
| diagnostics | 37 | 52 | 20 | 0 |
| async | 17 | 49 | 2 | 6 |
| domain | 0 | 48 | 1 | 1 |
| timers | 42 | 47 | 0 | 14 |
| module | 30 | 31 | 3 | 4 |
| perf | 4 | 29 | 0 | 5 |
| stream2 | 27 | 29 | 0 | 0 |
| bench | 0 | 28 | 0 | 0 |
| event | 26 | 28 | 0 | 0 |
| snapshot | 0 | 27 | 2 | 0 |
| util | 10 | 25 | 1 | 13 |
| require | 19 | 24 | 1 | 0 |
| dns | 0 | 22 | 0 | 10 |
| cli | 3 | 21 | 1 | 1 |
| console | 21 | 21 | 0 | 1 |
| compile | 0 | 20 | 4 | 0 |
| promise | 10 | 20 | 0 | 0 |
| v8 | 14 | 19 | 4 | 1 |
| fastutf8stream | 0 | 17 | 0 | 0 |
| path | 11 | 16 | 1 | 0 |
| readline | 0 | 15 | 0 | 7 |
| url | 9 | 14 | 0 | 1 |
| webstreams | 0 | 14 | 0 | 2 |
| assert | 7 | 13 | 0 | 1 |
| performance | 4 | 13 | 0 | 2 |
| common | 4 | 11 | 2 | 0 |
| pipe | 6 | 11 | 0 | 0 |
| stdin | 11 | 11 | 0 | 0 |
| next | 8 | 10 | 0 | 0 |
| shadow | 0 | 10 | 0 | 0 |
| trace | 0 | 10 | 1 | 7 |
| watch | 0 | 9 | 0 | 3 |
| file | 7 | 8 | 0 | 0 |
| os | 6 | 7 | 0 | 2 |
| source | 1 | 7 | 1 | 2 |
| stdout | 6 | 7 | 0 | 0 |
| events | 5 | 6 | 0 | 3 |
| global | 4 | 6 | 1 | 2 |
| webworker | 0 | 6 | 2 | 0 |
| gc | 0 | 5 | 1 | 0 |
| heapdump | 1 | 5 | 0 | 0 |
| listen | 0 | 5 | 0 | 0 |
| node | 0 | 5 | 1 | 0 |
| querystring | 3 | 5 | 0 | 0 |
| readable | 4 | 5 | 0 | 0 |
| stdio | 3 | 5 | 0 | 0 |
