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
