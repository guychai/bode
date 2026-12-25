<img src="assets/icon.svg" width="64" height="64" alt="">

# bode

A JavaScript engine and Node.js-compatible runtime written from scratch in
[Blood](https://blood-lang.org). No V8, no QuickJS: the lexer, parser, bytecode
compiler, VM, garbage collector and built-ins are all Blood.

Correctness is measured against [test262](https://github.com/tc39/test262) for the
engine and, later, Node's own `test/` suite for the runtime. The compatibility target is
**Node.js 26 (LTS)**: its APIs and its `v26.x` test suite. The test tooling itself runs on
Node 26 (pinned in `mise.toml`).

## Status

Pre-alpha. The engine passes **40,599 / 42,070 (96.5%)** of test262 (built-ins, language,
annexB; 6,999 skipped by feature, e.g. Intl, Temporal, Atomics). Implemented: the ES2025
language including modules, top-level await, generators and async, except `with`,
direct-eval scoping and tagged templates; and the standard built-ins, including Proxy,
Reflect, BigInt, typed arrays, iterator helpers, Promise, a from-scratch RegExp engine and
Unicode case mapping and normalization. Not yet: the Node.js runtime.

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

Created in [T3 Code](https://t3.codes).
