# Trial: worker threads as threads of one process

Branch `trial/threads`, not to be merged. `BODE_THREADS=1` makes `new Worker()` start a thread with an engine of its own (`src/thread.blood`).
Messages still go over sockets. The programs in `tools/threads-trial/` repeat the checks.

## What belongs to the process

"Done" is done in the trial.

| What | Where | Verdict |
|---|---|---|
| The engine itself: heap, frames, machine code, regions for code | `Vm` is passed everywhere | safe |
| Place of the `Vm` on the stack, for the JIT | `src/jit_layout.blood:516` | easy, done. Without it the JIT turns itself off, silently |
| Conservative scan of the stack | `src/tidy.blood` `pin_stack` | safe, bounds are per `Vm` |
| Stack guard | `src/stack.blood:51`, `src/thread.blood` `THREAD_STACK` | easy, done; 516 MB of address space per thread, too much where that is limited |
| `mprotect` while others run | `jit_run.blood:290`, `jit_regexp.blood:1428`, `wasm_jit_run.blood:92`, `crypto_code.blood:268`, `crypto_mont.blood:173` | safe, each engine has its own regions |
| Memory for code, free blocks, lent bytes | `src/thread.blood` `Vm.release` | easy, done: given back by hand. A new kind that is forgotten there is a leak |
| Blood's allocator | slabs of an ended thread | hard outside of the runtime: 1 MB lost per thread that ends. Avoided by keeping threads |
| malloc's limits | `src/node_share.blood` `own_pages`, `src/pages.blood:75` | easy: a lock (done); better a plain mapping (`BODE_SHARED=map`) |
| Growing the heap ahead (`sbrk`) | `src/pages.blood:71` | easy, main engine only |
| Descriptors | every `close`; `src/thread.blood` `fd_opened`, `fd_closing` | **hard to keep right**: one mistake hits another engine. The limit is shared, too |
| Environment, TZ | `src/node_sys.blood:249-272` | easy, done: a copy per engine. The main thread still changes that of the C library while others may read it (`temporal_zone.blood:311`): needs a lock |
| Working directory, umask, ids | `lib/internal/worker.js`, `src/node_bind.blood:471` | safe: workers may not change them, as in Node; following the directory becomes needless |
| Exit | `src/node_bind.blood:473` | easy, done: unwinds the engine (`Vm.end_engine`) |
| Heap limit | `src/realm.blood:235,279` | easy, done; `kill()` would end all |
| Traps of Blood, `exit(70)`, `abort()` | `src/jit_mark.blood:127`, `napi_async.blood:398`, `napi_threads.blood:153,165` | **cannot be contained**: they end the process |
| Signals | `src/napi_async.blood` `start_quiet_thread`, `node_sys.blood:475-497` | safe: blocked in the threads; `sys_spawn` resets the mask |
| Terminal mode | `src/node_repl.blood:86` | main engine only |
| `fork` without `exec` | `src/node_share.blood:297` | not possible with threads; only the nursery of process workers needs it |
| Pool for slow work | `src/pool.blood` | easy, done: handed from engine to engine. One pool for all, as in Node, would be right |
| Node-API, V8's C++ API | `src/napi_shim.blood:18-23,138,166,202`, `node_napi.blood:64`, `v8_shim.blood:31-49`, `v8_direct.blood:42` | **hard**: one block and one thread per process. Several engines at once crash |
| `node:ffi` callbacks | `src/node_ffi.blood:256`, `napi_threads.blood:158` | easy for the address (falls back), the rest depends on the line above |
| SQLite's file locks | `src/sql/os.blood` | safe by design (locks of open files), not tried |
| WebAssembly | traps are checks, no signals | safe |
| Processor time | `src/node_bind.blood:501` | easy: `RUSAGE_THREAD` for `worker.cpuUsage()`, not done |
| Trace events | `lib/internal/trace_writer.js:12` | easy: takes the process id for the thread's, not done |
| Inspector, profilers, startup snapshots | state is per `Vm` | not tried |

## Numbers

Quiet machine with 4 cores; medians, or the best of three to five runs.

| | threads | processes | Node |
|---|---|---|---|
| start until `online` | 20.6 ms | 8.0 ms | 8.0 ms |
| start until `exit` | 30 ms | 20 ms | 11 ms |
| the first worker of a program, until `online` | 32 ms | 38 ms | 13 ms |
| small message, there and back | 40 us | 37 us | 22 us |
| 1 MB, there and back | 0.49 ms | 0.49 ms | 0.16 ms |
| memory for 1 / 8 / 32 workers, each | 19.5 / 16.5 / 15.8 MB | 29.2 / 11.6 / 9.5 MB | 10.7 / 7.2 / 6.7 MB |
| arithmetic, 1 / 4 at once | 518 / 589 ms | 520 / 590 ms | 1448 / 1480 ms |
| small objects, 1 / 4 at once | 1763 / 2834 ms | 1715 / 2739 ms | 211 / 477 ms |
| compiling all the time, 1 / 4 at once | 63 / 101 ms | 62 / 79 ms | 358 / 781 ms |
| buffers of 3 MB, 1 / 2 / 4 at once | 800 / 887 / 1146 ms | 819 / 810 / 405 ms | 551 / - / 801 ms |

The last line compares two things at once: forked workers have other limits of malloc and keep such buffers in the heap. What it shows
is that threads get 1.4 times slower at four. A program without workers: 1.3 % more processor time (2615 to 2647 ms), 0.7 ms more at the start; close to noise.

## Node's tests

172 tests of the areas worker, webworker, broadcastchannel, messagechannel, atomics, and addons with workers: 164 pass with threads, 167 with
processes. Only with threads fail `node-api/test_worker_terminate` (crash), `test-worker-init-failure` (waits for ever without descriptors),
`test-worker-fs-mkstemp-terminate` (a descriptor of the kept pool). With the usual limit of 3 GB of address space it is 147, as threads cannot be started.
