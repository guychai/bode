# Node's tests that still fail

These of Node's own suite are not in `tests/node/passing.txt`. What only looks at V8, OpenSSL, ICU or Node's own source files is in `tests/node/left-out.txt`, with the reason, and is not counted.
**Open** can be repaired in bode. **On purpose** follows the rule in `AGENTS.md` about where bode differs from Node (2027-01-01).

| Test | What it wants, and why it fails | |
|---|---|---|
| `abort/test-addon-uv-handle-leak` | a report of libuv's open handles, and an abort, when a worker ends while an addon still has some | Open |
| `pummel/test-heapdump-dns`, `-fs-promise`, `-http2`, `-inspector`, `-secure-context`, `-tls`, `-urlpattern`, `parallel/test-heapdump-fs-mkdir-recursive`, `sequential/test-perf-hooks-histogram-heapdump` | heap snapshots with nodes for C++ objects of Node or its libraries (`NodeAresTask::List`, `FSReqPromise`, `nghttp2_memory`, `InspectorSession`, `ctx`, `NodeBIO`, `ada::url_pattern`, `FSContinuationData`, histogram chunks). In bode these are JavaScript objects, which the snapshot shows as such | On purpose: a snapshot shows what there is |
| `parallel/test-crypto-digest-cache-fips` `:75`, `test-crypto-no-algorithm` `:19`, `test-webcrypto-supports-fips` `:125` | `setFips(1)` succeeds. bode is no validated module and refuses to say that it is one | On purpose |
