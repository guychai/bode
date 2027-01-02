<img src="assets/icon.svg" width="64" height="64" alt="">

# bode

[![tests](https://github.com/guychai/bode/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/guychai/bode/actions/workflows/tests.yml)

A JavaScript engine and Node.js-compatible runtime written from scratch in
[Blood](https://blood-lang.org). No V8, no QuickJS: the lexer, parser, bytecode
compiler, VM, garbage collector and built-ins are all Blood.

Correctness is measured against [test262](https://github.com/tc39/test262) for the engine
and against Node's own `test/` suite for the runtime. The compatibility target is
**Node.js 26 (LTS)**: its APIs and its `v26.x` test suite. The test tooling itself runs on
Node 26 (pinned in `mise.toml`).

## Status

Pre-alpha: do not run anything important on it.

- **Engine:** 51,948 of the 51,968 [test262](tests/test262/summary.md) tests it runs pass, those of Intl among
  them. Another 537 are skipped by feature (a few proposals).
- **Runtime:** 5,855 of the 5,868 [Node tests](tests/node/summary.md) that apply pass; 21 more are left out, as they only look at V8, OpenSSL or the inside of Node. Tests of V8 or Node internals
  are not counted, each with the reason in [left-out.txt](tests/node/left-out.txt).
- **Packages:** `tools/packagetest.mjs` runs programs that use some 100 packages from npm and compares them with Node:
  Express, Fastify, NestJS, React, Vue, TypeScript, Babel, webpack, Vite, Next.js, ESLint, Jest, Vitest, npm and pnpm among them, and native addons such as sharp, lmdb, swc, onnxruntime and polars.
  `tools/suitetest.mjs` runs the test suites of some 180 packages themselves, of noble-curves only the quick part, as the rest takes Node itself many minutes (bode up to twice as long).
  Programs of our own there use some 300 more, from Prisma and Playwright to code generators, clients of databases and tools that patch `require`.
  They end as with Node; what differs for a reason is in `tests/suites/stays.txt`.
- **There:** CommonJS and ES modules with loader hooks, type stripping, streams, fs, net, http, fetch, dgram, dns,
  child processes, cluster, worker threads, zlib with brotli and zstd, readline, the REPL, vm, the permission model,
  web streams, the test runner with coverage, Intl with every calendar of Node, Temporal, sqlite, Web Storage, crypto and WebCrypto,
  WebAssembly with its GC, SIMD, threads and exceptions, wasi, tls and https (1.2 and 1.3), http2, ZIP archives and vfs,
  the web's Worker, native addons through Node-API, V8's C++ API, NAN and ffi (Linux on x86-64), single executable applications, startup
  snapshots, ShadowRealm, the inspector with `node inspect`, CPU and heap profiles.
- **Missing:** the rarer parts of V8's C++ API for addons, and OpenSSL's functions, which a few of them (nodegit) take from the binary.
- **Different:** each worker thread has a thread pool of its own.
- **Speed**, against Node on one x86-64 machine: bode starts in a third of the time (`-e 0`: 10 ms, Node 26). Large programs such as
  TypeScript's checker, ESLint, webpack and Jest take 0.6 to 0.8 times Node's CPU time, but up to 1.6 times its elapsed time, as bode does on one
  thread what Node spreads over several, and mostly more memory ([docs/LARGE.md](docs/LARGE.md)). Small servers take 0.8 to 1.6 times Node's CPU
  time for a request, whole applications such as those of NestJS, Apollo and React 1.1 to 1.9 times ([docs/SERVERS.md](docs/SERVERS.md)). Of 69 small measurements (`tools/bench/run.mjs`) 18 are as fast as in Node or faster,
  and the median takes 1.8 times as long; furthest behind are `Buffer.alloc`, comparing strings, regular expressions and
  private fields.
- **1.0** will mean: somebody independent has audited the cryptography and TLS, arm64 is supported as x86-64 is, and programs in real use had no wrong results for some months. Passing the tests is not enough for that:
  they all passed while 0.0.1 to 0.0.3 had faults that gave wrong results ([docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) says how the compiler to machine code is checked for these now).
- **Not secure:** the cryptography is a new implementation that nobody has audited. Do not protect anything
  that matters with it.
  Nor is `--permission` a wall against code that you do not trust, as in Node: with `--allow-worker` a program can start a worker without any restrictions.

## Install

On Linux on x86-64 with glibc 2.28 or newer (Debian 10, Ubuntu 20.04, RHEL 8). Version 0.0.3 needs a processor with AVX2 (from about 2013 on); versions after it run on those from about 2009 on. Take the archive from
[Releases](https://github.com/guychai/bode/releases), unpack it where you like, and put its `bin` into `PATH`:

```sh
curl -fLO https://github.com/guychai/bode/releases/download/v0.0.3/bode-v0.0.3-linux-x64.tar.xz
tar -xJf bode-v0.0.3-linux-x64.tar.xz
export PATH="$PWD/bode-v0.0.3-linux-x64/bin:$PATH"
bode file.js
```

In there are `bode`, the same program as `node`, and `npm` and `npx`. So while this folder comes first in `PATH`, all that asks for `node` gets bode.
To go back to your Node, take it out of `PATH` again.

## Build

On Linux (x86-64) with git, Clang 16 or newer (Ubuntu 24.04 and Debian 13: `apt install git clang`; Debian 12 has an older one) and about 6 GB of memory. For the full speed it has to be Clang 19 or newer (on Ubuntu 24.04: `apt install clang-19`, and `/usr/lib/llvm-19/bin` first in `PATH`):
older ones cannot read the profile that bode is built by, and `tools/build.sh` does without it then and says so. [mise](https://mise.jdx.dev) installs the versions of Blood and
Node that `mise.toml` names; without it, any Blood of that version will do.

```sh
mise trust && mise install && eval "$(mise env -s bash)"
tools/build.sh       # produces ./bode
./bode file.js
```

The binary runs on Linux with glibc 2.28 or newer (Debian 10, Ubuntu 20.04, RHEL 8), whatever system it was built on, and on x86-64 processors from about 2009 on (x86-64-v2: SSE4.2 and POPCNT). WebAssembly is interpreted, and much slower, on those without BMI2 and LZCNT, that is, before about 2013.

`tools/pack.sh` makes from it a folder that can be installed, and its tarball, laid out as Node's own: `bin/` with `node`, `bode`, `npm` and `npx`, the headers for native addons,
the manual page and the licenses. The same commit gives the same bytes: what is published can be compared with a build of your own.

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

bode is under the [MIT License](LICENSE). Its library follows that of Node.js, and it contains Unicode data and Mozilla's root certificates;
the terms of these are in [NOTICE](NOTICE).

Created in [T3 Code](https://t3.codes).
