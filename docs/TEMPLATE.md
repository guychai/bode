# An engine template for worker threads

A prototype on branch `trial/template`, not to be merged. `BODE_THREADS=1` makes workers threads that build their engine from nothing (the trial of
2026-12-26, `docs/threads-trial.md`), `BODE_THREADS=template` threads whose engine is a copy of a started one. Without it workers are processes, as on `main`.

## Where a start goes

Processor time of a whole process, on a busy machine, so only the proportions count:

| | user + system |
|---|---|
| the engine with all built-ins (`--engine empty.js`) | 4 ms |
| the runtime (`empty.js`) | 49 ms |
| the runtime and what a worker preloads | 55 ms |

Realm, atoms and built-ins are under a tenth. The rest is the library: parsing, compiling and running its modules. All of it is the same in every engine with the
same options and early environment (the key that the nursery already uses).

## Ways to share it

| | What it is | For | Against |
|---|---|---|---|
| A. Image, relocated | The memory of a started engine as one block, mapped privately by each thread at its own address, all pointers moved | Pages nobody writes to stay shared | Has to know every pointer. Blocks in it did not come from `malloc`, but Blood and machine code give them to `free` and `realloc`. Moving the pointers writes to most pages with objects |
| B. Snapshot read again | `load_snapshot`, as on disk | Exists | Makes every vector again, shares nothing |
| C. Numbers below N belong to the template | Each access asks which table | Shares objects too | A branch in the hottest paths of interpreter and machine code: the main program gets slower |
| **D. Frozen tables** | Vectors with capacity 0 are constants in Blood: copies share the memory, nobody frees it, the first write makes a copy | No pointer is moved, as all threads are in one address space. The type system does the copying. No change in the interpreter | Machine code writes without asking, so what it writes to is copied at once. The first write copies a whole table |

D is built, in `src/template.blood`.

- **Owner:** the process. The template is one write-protected block that nobody frees. A write by mistake ends in a fault, not in somebody else's data.
- **Made by** the first worker, once it has loaded what each worker needs. It goes on as a worker. Those asked for meanwhile wait for the template.
- **Rule:** a frozen vector holds only frozen ones, since the copy at the first write is flat.
- **What is in it** is what a startup snapshot has, so `snapshot_obstacle` and `forget`/`renew` of the library's modules decide here as well.

| Writes to what looks constant | What happens |
|---|---|
| Inline caches in `vm.code` and `vm.ics`, fused instructions | the first one copies the table |
| Counters and tables of the JIT | not in the template: each engine has its own `JitState`, and its own machine code |
| Marks of the collector | in objects and strings, whose tables each engine has for itself |
| Lazy compiling | adds to `vm.code` and `vm.protos`; the syntax trees stay shared |
| Links put together when read | only strings of the engine itself are links |
| Elements of objects, maps, buffers, `watched`, prototypes | copied for each engine at the start |

## Numbers

Best / median of three rounds in which the four took turns, 4 cores, no build and no suite of this project running. The machine still had a load of 4 to 6 from other work, which disturbed the first round most; so read the best values, and small differences as none.
The binary of "threads" and "processes" is that of the prototype, with its faster start of workers.

| | threads | threads with template | processes | Node |
|---|---|---|---|---|
| empty CommonJS file, until `online` (ms) | 23.4 / 32.9 | 3.3 / 3.5 | 9.7 / 10.9 | 9.9 / 13.3 |
| the same, until `exit` | 31.3 / 44.6 | 5.5 / 5.7 | 16.4 / 19.0 | 11.0 / 15.0 |
| module with an import, until `exit` | 33.0 / 33.0 | 6.2 / 6.9 | 19.7 / 25.2 | 12.3 / 16.2 |
| the first worker of a program, until `online` | 35 / 38 | **71 / 93** | 46 / 56 | 16 / 16 |
| processor time for one worker, start to end (ms) | 36.3 / 39.0 | 8.1 / 8.9 | 22.2 / 27.6 | 13.4 / 18.5 |
| memory, 1 worker (MB) | 18.5 | 25.9 | 30.7 | 9.9 |
| memory, each of 8 | 15.4 | 10.6 | 11.0 | 7.1 |
| memory, each of 32 | 14.9 | 8.8 | 9.6 | 6.7 |
| small message, there and back (us) | 36 | 37 | 37 | 21 |
| 1 MB, there and back (us) | 516 | 519 | 540 | 169 |
| arithmetic, 1 / 4 at once, each (ms) | 524 / 732 | 532 / 725 | 546 / 735 | 1463 / 1842 |
| small objects, 1 / 4 at once | 872 / 1548 | 886 / 1533 | 901 / 1559 | 239 / 643 |
| compiling, 1 / 4 at once | 61 / 102 | 63 / 110 | 59 / 102 | 246 / 968 |
| buffers of 3 MB, 1 / 4 at once | 157 / 492 | 183 / 476 | 818 / 408 | 342 / 1070 |

A program without workers, `main` before the branch against the prototype: empty program 44.1 against 44.6 ms, mixed program 565 against 569 ms of processor time (best). No difference beyond noise.

Tests: of 186 tests of the areas worker, webworker, broadcastchannel, messagechannel, atomics and addons with workers, 175 pass with the template and 180 with processes. All six failures with processes are outside of `tests/node/passing.txt`. Only with the
template fail `addons/async-cleanup-hook`, `addons/uv-thread-name`, `node-api/test_worker_terminate` (crash), `test-worker-init-failure` (waits for ever), `test-worker-fs-mkstemp-terminate`. They need an address space without limit, 516 MB for each thread.
About 8,500 workers of the final build under `churn.mjs` and `stress.mjs`, a part of them ended early, gave no wrong result. Without workers: `packagetest` 33 of 33, and the 667 tests of Node that the change for processes touches (areas process, child-process, cluster, module-hooks, es-module) without a regression.
`jitfuzz` twice ran into its
time limit, so there is no full run of it; the one difference it showed (seed 272) is there on `main` as well. test262 and the whole of Node's tests were not run.

### The tests that differ

175 of 186 pass with the template, 180 with processes. The five that only fail with threads, each cause seen in a small program of its own:

| Test | Cause |
|---|---|
| `addons/async-cleanup-hook/test.js` | "Module did not self-register": the constructor of an addon runs at the first `dlopen` of the process, and the module it registers is known to that engine only. Needs one table for the process |
| `addons/uv-thread-name/test.js` | The same. If only the worker loads the addon it works, and the name of the thread is right |
| `node-api/test_worker_terminate/test.js` | Ends the process (SIGSEGV), only if the main thread loaded the addon before: its calls are bound to the library of the first engine, whose state block belongs to the main thread. Needs a block for each thread |
| `parallel/test-worker-init-failure.js` | With 128 descriptors for 256 workers the message that starts a worker arrives without some of its descriptors (`MSG_CTRUNC`), and the worker waits for ever. With processes each has a limit of its own. Has to be reported as `ERR_WORKER_INIT_FAILED` |
| `parallel/test-worker-fs-mkstemp-terminate.js` | One descriptor more than before: the eventfd of the thread pool, which is kept for the next engine. It is one, however many workers follow; one pool for the process would have it from the start |

Six fail in both, none of them in `tests/node/passing.txt`: `addons/worker-addon/test.js` and `addons/worker-buffer-callback/test-free-called.js` (with threads already at "did not self-register"), `node-api/test_worker_buffer_callback/test-free-called.js`,
`node-api/test_threadsafe_function_shutdown/test-reentrant-release.js`, `parallel/test-worker-track-unmanaged-fds.js`, `pummel/test-worker-take-heapsnapshot.js`.

## What the prototype taught

- **Compile before freezing.** Functions of the library wait until they are first called. A template of a merely started engine makes each copy compile the same ones, and each compile writes to code, prototypes and library. So the
  functions that ordinary workers use are compiled before (`lib/internal/worker/warm.js`, generated by `tools/threads-trial/learn.mjs`). Compiling all of them made each copy 2.4 MB larger and no faster.
- **Load before freezing.** What a worker with a file needs beside that (`fs`, the pool, the loader for modules) is now loaded by `preload` in `lib/internal/worker/nursery.js`, which forked workers use as well.
- **The engine that made the template is of no use** once the template exists: it goes, and its thread begins again as a copy.
- **Shared memory may not come from malloc.** `own_pages` gets a block of its own only while the thread has no free memory. After an engine ended it has a lot, and the first test with two workers at once failed in 18 of 40 runs. With threads,
  shared memory is always a plain mapping.
- **A copy changes few pages.** Of what a copy has of its own when it ends, these pages of 4 KB differ from the template: objects 214 of 330, strings 16 of 119, function prototypes 27 of 121, code 92 of 270, shapes 2 of 20, atoms 5 of 65.
  Mapping these tables page by page (`MAP_PRIVATE` of a memfd) instead of copying them whole would save an estimated 2.3 MB for each worker. Not built: it needs vectors whose memory Blood neither frees nor grows, and it depends on marks being
  outside of the objects.
- **Open:** each copy that ends leaves about 28 KB behind in malloc's memory. Plain threads do not. The cause is not found.
- **The list of fields in `Template` is kept by hand.** A new field of `Vm` that is forgotten there is empty in copies, without a complaint. Before this can stay, a test has to compare a copy with a started engine field by field.

## What else threads need before they could replace processes

Days are days of work of one person or agent who knows the code, with tests. "Node too" says whether Node lives with the same limit.

| What | State now | What it takes | Days | Node too? |
|---|---|---|---|---|
| Addons: Node-API (`napi_shim`) | Each engine loads a library of its own, but an addon is bound to the first one, whose one state block belongs to one thread. Calls from another engine return 0, or crash | One library for the process, its block found through a thread-local word (a `PT_TLS` segment in the library, one load more per call). That word being 0 replaces the comparison of threads. Tables of `vm.node.napi` stay as they are | 3-4 | no |
| Addons: registering | `dlopen` runs the constructor of an addon only the first time: "did not self-register" in the second engine | A table for the process from handle to registered module, under a lock, as Node has | 1 | no |
| Addons: V8's C++ API (`v8_shim`, `v8_direct`) | The addresses of the block and of the isolate are written into its code | Both through the same word; the inlined functions of V8's headers read the isolate, so each engine needs one | 3-5 | no |
| Descriptors | One wrong `close` hits another engine. 47 `sys.close(` in `lib/`, 16 `Libc.close(` in `src/`, 64 places that open some | One owner per descriptor: opened and closed only through a table with engine and generation, checked in debug runs; those of an ended engine are closed from it | 4-6 | shared as well, but its handles own them |
| Running out of descriptors | `test-worker-init-failure` waits for ever, the limit is one for all | The start of a worker has to report the failure | 1 | the limit, yes |
| A crash | Traps of Blood, `abort()`, a real lack of memory end all | Cannot be contained. A process only loses the worker | - | yes: a crash of an addon or of V8 ends Node |
| Heap limit of a worker | Ends the worker, not the process | Done in the trial | 0 | yes |
| Pool for slow work | Handed from engine to engine; each running engine has its own four threads | One pool, with a queue of finished jobs per engine | 2 | one pool |
| Address space | 516 MB per thread for the stack; fails where that is limited | A smaller stack (`resourceLimits.stackSizeMb`), and the depth the interpreter allows made to fit | 1-2 | 4 MB per worker |
| Inspector, profilers | State is per `Vm`; the clients' ports go over descriptors | Not tried. The bridge between processes would become a queue | 2-3 | per isolate |
| `process.chdir`, ids | Workers may not call them, and following the directory becomes needless | Remove code | 0.5 | yes |
| `process.umask()` | Reading it sets it to 0 for a moment, which another thread can hit | Read it from `/proc/self/status` | 0.5 | yes, the same race |
| Environment, `TZ` | A copy per engine; the main thread changes that of the C library while others may read | A lock, or no use of the C library's | 1 | yes, with a lock |
| Memory after the end | Kept threads and slabs are used again | Done, but each new kind of memory outside of vectors must be added to `Vm.release` | - | no |
| Names, processor time, trace events per thread | Those of the process | Small calls | 1 | per thread |

Together about 20 to 27 days, over a third of it for addons. Processes need none of it.

## Recommendation

**Threads with a template, but later and in steps; processes stay the default until the last one.** With a template, threads start three times faster than processes and twice as fast as Node, for a third of the processor time and slightly less memory. Without one they lose
to processes as soon as there are several. The weak point is the first worker, which has to make the template (step 4). What speaks against them now is not speed: a mistake with a descriptor or a crash reaches the whole program, and addons do not work in two threads yet. The template also depends on tables that `feat/heap` and `feat/large` are changing.

| Step | Days | Risk |
|---|---|---|
| 1. Into `main` now, for processes: `preload` and the place of the title (`lib/internal/process.js`, `lib/internal/worker/nursery.js`) | 0.5 | low |
| 2. Threads behind a switch, off: `src/thread.blood` and the small changes in other files | 3-4 | low |
| 3. The template, once the heap and the parser are settled. With a test that compares a copy with a started engine, and the leak found | 5-6 | middle: a forgotten field |
| 4. The first worker: start it without a template and make that when a second one is asked for, or when the program is idle | 2 | low |
| 5. Descriptors with one owner; the failure of a start reported | 5-7 | **high**: one mistake hits another engine |
| 6. Addons: a state block for each thread, registering, V8's API | 7-10 | **high** |
| 7. The rest of the table above: pool, stack, inspector, environment, small calls | 7-10 | middle |
| 8. Tables page by page, about 2.3 MB less for each worker | 3-4 | middle, can be left out |
| 9. Messages through memory instead of sockets | 3-4 | middle, can be left out |
| 10. Full suites, stress and sanitizers with threads, then the default | 3-4 | - |

About 33 to 44 days without 8 and 9. Decide again after step 4: until then little is lost if processes stay.

By-products:

- For processes, step 1: per worker with a file 5 to 6 ms less processor time (of about 35), for 0.8 MB more memory each.
- Forked workers handle buffers of 3 MB four times slower than the main program (818 against about 200 ms): probably malloc gives the memory back each time, for `own_pages` changes its limits. Worth a look on `main`. Not tried.
- A template kept in a file or in the binary could start the main program without loading the library, which is over 90 % of its 45 ms. Not tried; it has to be mapped at a fixed address.
