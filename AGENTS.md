# Working on bode

bode is Node.js written from scratch in [Blood](https://blood-lang.org): its own JavaScript engine and
its own runtime. The goal is full parity with **Node.js 26 (LTS)**, native addons included. Read
`docs/ARCHITECTURE.md` before changing anything; this file is about how to work.

## Rules

- Everything is Blood, or JavaScript in `lib/`. No V8, QuickJS, OpenSSL or other C library: libc only.
  Blood's own standard library and packages are fine.
- Never edit, skip or special-case a test to make it pass. If something cannot work yet, say so.
- Node's library source is the reference for behaviour, order of validation and error texts. Write our own,
  smaller code; do not paste whole files. Credit what is followed closely in `NOTICE`.
- bode replaces Node for programs, not for Node's own inside. Where the two could differ, the first of these that applies decides:
  1. What a program or package could notice is as in Node. For the language itself that is the standard, also where V8 deviates from it, unless a package in wide use depends on V8's way; for what is shown (dates, time zones,
     messages) it is Node.
  2. What only a test of V8, OpenSSL or Node's inside notices is done the simplest way, and written down (`docs/LAST_TESTS.md`).
  3. Nothing claims to be what it is not, least of all about security: `setFips(1)` is refused, and heap snapshots show what there is.
- Correct first, then fast. The section "What makes it fast" in `docs/ARCHITECTURE.md` holds rules that engine
  changes must keep.
- Cryptography and TLS fail closed, compare secrets in constant time, and are described as unaudited.
- No personal data, machine details or secrets in code, commits or requests to outside services.

## Set up

```sh
mise trust && mise install && eval "$(mise env -s bash)"   # Blood and Node in the versions of mise.toml
git submodule update --init --depth 1    # test262
tools/fetch_node_tests.sh                # Node's tests, into third_party/node (not committed)
blood check                              # type check only
tools/build.sh                           # ./bode: `blood build`, and then the library's image, without which it starts slower
```

`tools/build.sh` builds by a profile (`tools/bode.profdata`); `tools/profile.sh` makes it anew in about ten minutes, after large changes of `src/`.

`lib/` is embedded in the binary. After any change to it:

```sh
node tools/lint_lib.mjs && node tools/gen_lib.mjs && tools/build.sh
```

To try a change in `lib/` without a build, run with `BODE_DEV_LIB=$PWD/lib`: library modules then come from that
folder. New modules still need a build, and so does the final test. Do not run `blood check` during a build in the
same checkout: it makes the build give up. The versions of Blood and Node are pinned in `mise.toml`, for the runs on GitHub too:
a new version of Blood is a change of its own, with all test suites, and is tried against the list of traps below.

## Where things are

| Path | Contents |
|---|---|
| `src/` | The engine; `b_*.blood` are the built-ins, `node_*.blood` the native half of the runtime |
| `src/node_bind.blood` | Table of the `sys.*` functions that `lib/` calls. Each module has its own range of ids |
| `src/node_sys.blood` | libc calls. New symbols also go in `package.blood` under `ffi.symbols`, and in `tools/glibc/symbols.txt` with the version that they have in glibc 2.28 |
| `lib/` | Node's modules in JavaScript, wrapped as `(exports, require, module, process, sys)` |
| `lib/internal/loop.js` | The event loop |
| `lib/internal/moment.js` | What a module keeps of the process or the moment, for heaps that go on elsewhere: images, snapshots, copied workers |
| `tools/` | Test runners and generators |
| `tests/` | Baselines of both test suites, and smoke tests |

Generated, never edited by hand: `src/node_lib*.blood`, `src/unicode_tables.blood`, `src/zone_names.blood`, `src/zone_data.blood`,
`src/temporal_calendar_tables.blood`, `src/words.bin`, `src/collation.bin`, `lib/internal/tls/root_certs.js`, `lib/internal/intl/locales/`, `lib/internal/intl/dates/`,
`lib/internal/intl/numbers/`, `lib/internal/intl/zones/`, `parents.js`, `places.js`, `rules.js`, `tags.js` and `shared.js` there.
Leave these out when searching: their lines are enormous. On a merge conflict in `src/node_lib*.blood`, take
either side and run `node tools/gen_lib.mjs`.

## Testing

```sh
node tools/nodetest.mjs http stream --jobs 2 --failures   # areas, suites, or prefixes of test names
node tools/nodetest.mjs --compare                         # against tests/node/passing.txt
node tools/test262.mjs built-ins/Array --failures
node tools/test262.mjs --compare                          # against tests/test262/passing.txt
node tools/wasmtest.mjs                                   # WebAssembly's core suite, a clone of
                                                          # WebAssembly/testsuite in third_party/wasm-testsuite
node tools/imagetest.mjs                                  # the library's image: used, refused where it must be, nothing of the building machine in it; after changes of lib/ that is loaded at the start
node tools/cachetest.mjs                                  # byte code in the compile cache: used, refused when damaged; after changes of the byte code, the compiler or src/code_cache.blood
node tools/smoketest.mjs                                  # tests/smoke, also with --gc always,3000, and with --gc dead,2000, which overwrites what a collection frees; with --gc rest,dead after changes of what a sleeping program does (Vm.rest)
BODE_JIT=check node tools/smoketest.mjs                   # the same, where machine code looks whether what it believes is so; after any change of the JIT
BODE_JIT=always,narrow node tools/smoketest.mjs            # the same with machine code for old processors, without AVX2 and all that is newer; after any change of what asks for them (`Vm.has_avx2`)
sudo tools/roottest.sh NODE BODE                        # what changes when a program that runs as root changes its user, against Node; on GitHub
tools/oldtest.sh                                          # does the binary start with glibc 2.28, and work? In containers of old systems, with the smoke tests and addons; for new functions of the C library; on GitHub
tools/cputest.sh                                          # no instruction newer than x86-64-v2 in the binary, and does it work on an emulated processor of 2009? In a container; after changes of the build, of vectors, or of what asks the processor; on GitHub
tools/packtest.sh                                         # what tools/pack.sh makes to be installed: npm, npx, `-g` and addons in containers without Node and network, against Node's own tarball; needs docker; on GitHub
node tools/addontest.mjs                                  # native addons of our own in many workers, against Node; after changes of src/napi_*, src/v8_* or src/node_ffi.blood
node tools/packagetest.mjs                                # programs and tools from npm, against the output of Node
node tools/suitetest.mjs semver ws                        # the test suites of npm packages themselves, with Node and with bode (tests/suites); needs bubblewrap; --turns 3: how much processor time each takes, with both
node tools/doctest.mjs fs vm#28                           # the examples of Node's documentation, by pages or alone, with Node and with bode; what stays is in tests/docs/stays.txt; needs bubblewrap
node tools/bloodtest.mjs                                  # what src/ works around in Blood: is it still so? For a new version of Blood
node tools/lint_src.mjs                                   # what the compiler lets pass in src/, but goes wrong, and places in `vm.jit.words` used twice; the runners above check it first
node tools/jitfuzz.mjs --count 300                        # random programs with and without the JIT, against Node
node tools/jitfuzz.mjs --texts --count 300                # the same, mostly with joined and cut strings; after any change of strings
node tools/jitfuzz.mjs --lists --count 300                # the same, mostly with arrays made of others; after any change of lists.blood or jit_lists.blood
node tools/jitfuzz.mjs --bigints --count 300              # the same, mostly with BigInts; after any change of bigint.blood or jit_big.blood
node tools/jitfuzz.mjs --views --count 300                # the same, mostly with numbers in the bytes of DataViews; after any change of jit_dataview.blood
node tools/jitfuzz.mjs --bound --count 300                # the same, mostly with bound functions and `f.call(...)`; after any change of calls
node tools/jitfuzz.mjs --names --count 300                # the same, mostly with `for…in`; after any change of key_lists.blood
node tools/jitfuzz.mjs --hashes --count 300              # the same, mostly with what hash functions do: many numbers, shifts, typed arrays at constant indexes
node tools/jitfuzz.mjs --products --count 300            # the same, mostly with sums of products that are cut to 32 bits, of factors that are not always small integers
node tools/jitfuzz.mjs --pairs --count 300                # the same, mostly with small objects that are returned and taken apart at once; after any change of jit_unmade.blood or of exits
node tools/jitfuzz.mjs --indexes --count 300              # the same, mostly with indexes of plain objects and of what is above them; after any change of who hears of a change of a prototype
node tools/jitfuzz.mjs --spreads --count 300              # the same, mostly with objects made of others: spreads, `Object.assign`, the rest in a pattern; after any change of how objects are made
node tools/jitfuzz.mjs --lasts --count 300               # the same, mostly with variables read for the last time as operands of calls; after any change of what machine code holds in registers
node tools/jitfuzz.mjs --entries --count 300             # the same, mostly with loops whose variables change their type once they are hot; after any change of how machine code is entered
node tools/jitfuzz.mjs --scopes --count 300              # the same, mostly with small functions that share variables with their caller; after any change of scopes or of what is known of variables
node tools/jitfuzz.mjs --contexts --count 100             # the same, while contexts of node:vm come, change their built-ins and go; after any change of epochs.blood, realm.blood or of what is watched
node tools/jitfuzz.mjs --every --count 100                # the same, where machine code compares what it believes with what is so before each instruction (BODE_JIT=check:2)
node tools/jitfuzz.mjs --jit greedy,spoil --count 100    # the same where registers are always short, and what a taken one may overwrite is overwritten; after any change of code that takes registers
node tools/jitfuzz.mjs --jit twinless --count 100         # the same where the system does not let code be mapped twice; `small` with little memory for code; --kinds 92,150 takes only these patterns
node tools/worldfuzz.mjs --count 50                       # functions that got hot, and in which prototypes, methods, buffers, arrays and getters change in the middle of an expression, likewise; after any change of what machine code believes
node tools/worldfuzz.mjs --realms --count 50              # the same, where code of several contexts works with each other's objects
node tools/proxyfuzz.mjs --count 100                      # random proxies: handlers, targets, accesses and calls that change while machine code is at work, likewise; after any change of proxy.blood, jit_proxy.blood or how properties are read and assigned
node tools/withfuzz.mjs --count 200                       # random programs with names inside of `with`, likewise; after any change of scope_dynamic.blood or `jit_probe`
node tools/promisefuzz.mjs --count 100                    # random programs of promises and async functions, likewise; after any change of jobs or `await`
node tools/modulefuzz.mjs --count 100                     # random programs of several modules, likewise; after any change of imports, namespaces or what is known of variables
node tools/rxfuzz.mjs                                     # random regular expressions, likewise
node tools/wasmfuzz.mjs                                   # random WebAssembly modules, likewise
node tools/wasmgcfuzz.mjs --count 60                      # random modules with structs, arrays, casts and references that JavaScript holds, likewise, also while the collector overwrites what it frees; after changes of the garbage-collected part of WebAssembly
node tools/wasmdamage.mjs --count 30                      # the modules of WebAssembly's suite with bytes changed and hostile imports, likewise; after changes of the checks of modules, or of the JavaScript side
node tools/mathfuzz.mjs                                   # the functions of Math, powers, and numbers as texts, against Node bit for bit: 300,000 numbers each
node tools/collationfuzz.mjs                              # sorting by the rules of languages (Intl.Collator, localeCompare): the place of every character, and random texts, likewise; after changes of src/collation.blood
node tools/datefuzz.mjs                                   # dates, times and ranges of them in all languages and calendars, with random options, likewise; after changes of lib/internal/intl/patterns.js, datetime.js, zones.js or calendar.js
node tools/numfuzz.mjs                                    # numbers, currencies, units and ranges in all languages, with random options, likewise; after changes of lib/internal/intl/number.js, numerals.js or plurals.js
node tools/bigintfuzz.mjs                                 # random BigInts of all sizes, likewise
node tools/sqlitefuzz.mjs --count 100                     # random programs of node:sqlite with next to no memory, and databases whose writer is killed, loses power or goes on after errors of the disk, which both programs then open; needs strace; after changes of src/sql/
node tools/zlibfuzz.mjs                                   # what deflate and gzip give with all settings, likewise; after changes of src/node_deflate.blood or src/node_zlib.blood
node tools/packfuzz.mjs                                   # does what bode packs with Brotli, Zstandard, gzip and deflate come out again as it went in, unpacked by Node, and the other way round; after changes there
node tools/leaktest.mjs                                   # does 150 small things over and over and looks whether memory comes back; after changes of the collector or of who owns memory
node tools/surfacetest.mjs                                # keys, attributes, prototypes, names and lengths of all that is built in, against Node; what differs and stays is in tests/surface/stays.txt with the reason
node tools/codecheck.mjs                                  # reads the finished machine code: does somebody count on a register that a call of shared code changes? Needs objdump (binutils); after changes of shared code of the JIT, or of calls of it; with `--jit always` (17 minutes) before a release
node tools/exittest.mjs                                   # what leaves machine code each time and never gets better code, which only takes time and fails no other test; what stays so is in tests/exits/stays.txt with the reason; after changes of the JIT
node tools/httpfuzz.mjs                                   # random HTTP messages, whole and in pieces, against Node; after any change of the parser
node tools/answerfuzz.mjs --count 5 --cases 100           # servers that answer fetch and http.request with damaged, doubled, early and lying messages on kept connections, likewise; "WRONG" must never be there: a request got what was not for it; after changes of lib/internal/fetch/ or lib/_http_client.js
node tools/wsfuzz.mjs --count 5 --cases 200               # frames of WebSocket and streams of EventSource as a hostile server sends them, likewise; after changes of lib/internal/fetch/
node tools/h2fuzz.mjs --count 20                          # frames of HTTP/2 as a hostile peer sends them, likewise; after changes of src/h2_*.blood or lib/internal/http2/
node tools/tlsfuzz.mjs --count 5 --cases 100              # a man in the middle who damages TLS connections, likewise; "WRONG" must never be there; after changes of lib/internal/tls/ or src/tls_record.blood
node tools/apifuzz.mjs --count 20                         # built-in functions with hostile arguments, which detach, shrink, freeze and throw while a function works, likewise
node tools/syntaxfuzz.mjs --count 20                      # texts of programs, sound and broken: accepted or refused as by Node, with the same error; after changes of the lexer or the parser
node tools/semfuzz.mjs --count 4                          # generators, iterator helpers, classes, `with` and eval scopes in random programs, also with a collection at every turn, likewise; after changes of the compiler or generators
node tools/damagefuzz.mjs --count 20                      # damaged input for all that reads bytes or texts from outside: v8.deserialize, wasm, zlib, JSON, URLs, dates and more, likewise
node tools/cryptofuzz.mjs --count 20                      # all algorithms of node:crypto and WebCrypto with random and wrong input, damaged keys and certificates, likewise
node tools/wycheproof.mjs                                 # the published vectors of attacks on cryptography (Wycheproof: 70,000), against Node; parts of names choose files, as `ecdh rsa_oaep`; after changes there
node tools/holdtest.mjs --seconds 600                     # do built-in functions hold what they work with? Objects that nothing else holds, and a collection before each; for each such function that is new
node tools/bench/programs.mjs --bin ./old --bin ./bode     # how long real programs take, loading included (tools/bench/run.mjs: short pieces of code)
node tools/bench/builtins.mjs 'String#' --bin ./old --bin ./bode --bin node   # ns a call of each built-in function in its usual forms, and with --calls what programs lose by them; whole with --shard, on GitHub
node tools/bench/servers.mjs --bin ./old --bin ./bode --bin node   # what a request costs a server, by kinds, Express and Fastify included (docs/SERVERS.md)
node tools/bench/apps.mjs --bin ./old --bin ./bode --bin node   # the same for whole applications: cold start, throughput, times under steady load, memory; --each and --profile say where it goes. Installs npm packages: on GitHub
node tools/bench/apps.mjs nest --layers 30 --bin ./bode --bin node   # whose time a request takes, seen from outside: packages, library, engine and system calls, own code or shared. For names of the engine's functions build with `tools/build.sh ./bode-symbols --symbols`; with `--bin ./bode,BODE_JIT=ops` also by instruction
node tools/bench/connections.mjs --bin ./old --bin ./bode --bin node   # what connections cost at both ends: handshakes of TLS, answers over https and HTTP/2, messages of WebSockets
node tools/bench/memory.mjs --bin ./old --bin ./bode --bin node    # how much memory programs and servers take at most and at the end, or 10 s after a burst
node tools/bench/contexts.mjs --bin ./old --bin ./bode --bin node   # how fast functions of one script run in several contexts of node:vm, one after the other and by turns, and what a call into another one costs; --many 200,1000,400: many that stay
node tools/bench/pauses.mjs --bin ./bode --bin ./old --bin node    # how long a request waits for the collector where many objects live, at work and at rest
node tools/urlfuzz.mjs                                    # random URLs, host names and query strings, likewise; after any change of lib/url.js, lib/querystring.js, lib/internal/url.js or idna.js
node tools/costfuzz.mjs --shard 1/6                       # functions that get texts of strangers, with the same piece over and over: is there one whose time grows with the square of its input, and not in Node? After changes of parsers of any kind
./bode --expose-gc tools/threadstress.mjs                  # thousands of workers as threads, and what is left of them; after changes of src/thread.blood or of what an engine takes from the system
node tools/scopefuzz.mjs --count 100                      # hot functions with sloppy `eval`, `with`, `arguments` and closures whose scopes change late, likewise; after changes of scopes, names or `arguments`
node tools/scopefuzz.mjs --closures --count 100           # the same without `eval` and `with`: functions that share variables in all kinds of ways; after changes of late.blood, names.blood or how variables are compiled
node tools/threaddeath.mjs                                # workers stopped at any moment within all kinds of work, and messages, locks, waits and memories shared with one that changes or dies; after the same changes
```

- GitHub runs all of this for every push to `main` and to `feat/**` (`.github/workflows/tests.yml`), on many machines and in the time
  zone UTC: `gh run list`, `gh run view ID`. That is the full run that a change of the engine needs; run by hand what you work on.
- `node tools/remote.mjs 'COMMAND' 'COMMAND'` builds the pushed branch on GitHub's machines and runs each command on one of its own, with `./bode` there; `--bin RUN` takes
  the bode of an earlier run instead of a build, `--base RUN` puts another beside it to compare, `--get DIR` fetches the binary. Use it for builds, fuzzers and suites
  while other work runs on yours. It is no full run.
- To run one test by hand, pass the flags of its `// Flags:` line.
- 16 tests of TLS and signatures skip themselves unless a program `openssl-cli` lies beside the binary, in Node too.
  After changes there, run them with a copy of bode in a folder with a link of that name to the system's `openssl`.
- A change in the engine (`src/`, except `node_*.blood`) needs all of test262 and Node's tests before it is
  pushed. A change in one module needs its own tests and those of what depends on it.
- A change of the JIT also needs `jitfuzz` and `packagetest`: they find what the suites do not. `tools/jitbisect.mjs`
  finds the piece of machine code that is wrong, and `BODE_JIT=check`, with any program or suite, often the belief that is. These tools and `test262.mjs` stop when the JIT of the binary has turned itself off
  (`BODE_JIT=log` says why), as they would test nothing then.
- Tests that time out on a busy machine: repeat them alone before calling them failures, or passes.
- Refresh a baseline (`--save`) only from a full run without regressions.
- `tests/node/left-out.txt` names tests whose result says nothing about bode, with the reason. Only the owner of the project adds to it.
- `jitfuzz` ends with a list of the programs that it left out, since Node did not finish them either, and of those that were lost, as bode ran out of time or
  memory (`--memory MB` for each process). Lost ones are findings: look at them.
- A program that leaks can take the machine down. Run builds, suites and experiments with a memory limit:
  `systemd-run --user --scope -q -p MemoryMax=4G -- <command>` on Linux.
- Split long runs with `--shard I/N` and `--out`, then `--merge`.

## A new version of Node

A change of its own, with all test suites. What belongs to the version, in this order:

1. `mise.toml`, the tag in `tools/fetch_node_tests.sh`, `VERSION` and the versions beside it in `lib/internal/process.js`, and the texts that name the version (`git grep -F` for the old one). In `tools/pack.sh` the version, that of the npm that comes with it, and the sums of both.
2. The data that is asked of Node, with the new Node: `gen_unicode_tables`, `gen_unicode_text`, `gen_encodings`, `gen_idna`, `gen_calendar_tables`, `gen_zones`, `gen_dates`, after it `gen_numbers` and `gen_zone_names`, `gen_intl`, and `gen_words` and `gen_collation`
   (all in `tools/`; the head of each says how to run it). What has not changed there comes out the same.
3. Root certificates: `NSS` and its sum in `tools/gen_roots.mjs`, which says where to find them. It leaves out what has expired on the day that it runs, where Node's list has what was valid when that was made:
   made again later, it can have fewer. The smoke test `tls_roots` tells.
4. The files that hold what Node prints (`tests/smoke/*.txt`), made anew only where the new Node prints something else, and `tests/surface/stays.txt`. Then the suites; what fails is the work.
5. `NOTICE`, where it names versions of data.

## Traps

"Blood details that are easy to get wrong" in `docs/ARCHITECTURE.md` lists those of the language. The two
that cost the most:

- A native that holds objects while it calls JavaScript must push them on `vm.handles`, or the collector may
  free them. So must operators in the interpreter and what machine code calls, where nothing looks on the native stack during `gc()`.
- A function that runs user code needs `needs { Io } fails { Throw }`, and its calls need `?`.

## Git

- Small commits that say what changed for the user of bode. `main` always builds and has no regressions.
- Larger work goes on a branch `feat/<name>` and comes in with a merge commit. No force pushes to `main`.
- Describe a new module in a short section of `docs/ARCHITECTURE.md`, and update the status in `README.md`
  when an area starts or stops working.
