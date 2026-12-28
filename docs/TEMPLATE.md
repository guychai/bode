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

Together about 20 to 27 days, a third of it for addons. Processes need none of it.
