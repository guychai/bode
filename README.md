<img src="assets/icon.svg" width="64" height="64" alt="">

# bode

A JavaScript engine and Node.js-compatible runtime written from scratch in
[Blood](https://blood-lang.org). No V8, no QuickJS: the lexer, parser, bytecode
compiler, VM, garbage collector and built-ins are all Blood.

Correctness is measured against [test262](https://github.com/tc39/test262) for the engine
and against Node's own `test/` suite for the runtime. The compatibility target is
**Node.js 26 (LTS)**: its APIs and its `v26.x` test suite. The test tooling itself runs on
Node 26 (pinned in `mise.toml`).

## Status

Pre-alpha: do not run anything important on it.

- **Engine:** 43,556 of the 43,564 [test262](tests/test262/summary.md) tests it runs pass. Another
  5,505 are skipped by feature (Intl, Temporal and a few proposals).
- **Runtime:** 3,551 of the 3,952 [Node tests](tests/node/summary.md) that apply pass. Tests that
  need OpenSSL or Intl skip themselves and are not counted; neither are tests of V8 or Node internals.
- **There:** CommonJS and ES modules with loader hooks, type stripping, streams, fs, net, http, fetch, dgram, dns,
  child processes, cluster, worker threads, zlib with brotli and zstd, readline, the REPL, vm, the permission model, web streams.
- **Missing:** crypto, tls, https and http2, WebAssembly, Intl, the inspector and profilers, sqlite, wasi, native addons.
- **Different:** a worker thread is a process of its own. File system calls run on the main thread, without a pool.
  There is no JIT, so heavy computation is many times slower than in V8.

## Build

```sh
blood build          # produces ./bode
./bode file.js
```

## test262

```sh
git submodule update --init --depth 1
node tools/test262.mjs                     # built-ins, language, annexB
node tools/test262.mjs built-ins/Array -v  # one directory, every result
node tools/test262.mjs --compare           # regressions vs tests/test262/passing.txt
node tools/test262.mjs --save              # refresh the committed baseline
```

Current numbers: [tests/test262/summary.md](tests/test262/summary.md).

## Node's tests

```sh
node tools/nodetest.mjs http stream --jobs 2 --failures   # areas, suites or files
node tools/nodetest.mjs --compare                         # regressions vs tests/node/passing.txt
```

They are expected in `third_party/node/test`, a checkout of Node v26.15.1.

## License and credits

bode is under the [MIT License](LICENSE). Its library follows that of Node.js, and it contains Unicode data;
the terms of these are in [NOTICE](NOTICE).

Created in [T3 Code](https://t3.codes).
