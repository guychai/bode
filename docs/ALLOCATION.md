# Cheaper objects: a proposal

Not built. (A is being built on `feat/objects`.) This says what an allocation costs today, which designs would change that, what a prototype measured, and what each would risk.

## Today

`{ x, y }` takes 23 ns, in Node 2 ns. Machine code already makes the object without leaving, so this is what the layout asks for:

- An object is a slot of 144 bytes in `vm.objs`, found by its number, and its properties are a second block of memory: 32 bytes for each, with key, flags, setter
  and value, though the shape knows all but the value.
- Making one takes a number and a block from free lists and writes 4 to 6 lines of cache. The collector has emptied those lines long before, so most of them come from
  slow memory: that wait is most of the 23 ns.
- A dead object costs as much again as a visit by the sweep, which looks at each slot and puts number and block back into their lists.
- There are no generations. Each collection marks all that lives; `gc_threshold` grows with the heap to keep that in proportion.

## What was measured

A model in C that does the same reads and writes as each design: objects with two properties, one of 50 kept, 20,000 alive, collections included. That the model of today's layout
takes as long as bode does suggests that the others are about right, too. These are upper bounds for programs: allocation, that of strings
included, is about a third of the time that an HTTP server spends outside the kernel, and hardly any of that of numeric code.

| Design | ns for `{ x, y }` |
|---|---|
| Today | 23 |
| A. Values in the object, keys and flags only in the shape | 11 |
| B. A, and a nursery for new objects, which keep their numbers | 3 |
| C. A nursery whose objects are known by their address | 1.2 |

## A. Values in the object

The slot shrinks to 128 bytes: 64 for the header, the rest for the first four values of 16 bytes. More go into a block of values only. Accessors and unusual flags are the
business of the shape. Objects in dictionary mode keep a table of today's `Prop`s.

- Gain: about half of the time and of the memory of small objects. Property access stays as it is (machine code has the offset from the shape either way), but the sample of a constant
  that the JIT keeps moves.
- Work: `props` is used in some 230 places, which need functions in its place (`prop_value(o, i)`, `prop_flags(o, i)`). All of the JIT's code for properties, `add_fields`, `json_plain`, `structuredClone`,
  snapshots and `v8_*` know the layout. This can go in by steps, as the functions can first stand in front of today's layout.
- Risk: moderate. Each mistake shows in the suites, as it gives wrong values, not rare crashes. Programs with many shapes pay more, since a dictionary object has a second block.

## B. A nursery, with numbers

New objects are laid down one after the other in 1 MB, and `vm.objs` becomes a table of addresses. When the nursery is full, what the roots and the remembered set reach is copied out,
and only the entry in the table changes: all of the Blood code, which knows objects by number, goes on without knowing. Numbers of the dead are given back by walking over
those handed out since the last time.

- Gain: most of the time of allocation, and short-lived objects cost the collector nothing. Large heaps no longer stop for a full mark after each 200,000 objects.
- Work: A first. Then every store of an object into an older one needs a barrier that notes it, in some 1,150 places where Blood code uses `vm.objs[…]`, and in machine code. Each use of an object goes through the table, which
  is one more load than today's multiplication.
- Risk: high. A forgotten barrier is a use after free that shows once in a million collections, in a program of somebody else. It could only go in with a mode that checks all
  references after each minor collection, run over both suites. Addresses in machine code (`CA_ADDR`) hold until the next collection, as now, but that comes more often.

## C. Objects by address

What V8 does. All of Blood's code would have to find objects through handles instead of numbers: that is another engine. Not recommended: see D for what is.

## D. Objects that stay where they are, as in JavaScriptCore

Measured on the branch `trial/heap` on 2026-12-27; nothing of it is in the engine. D is four ideas, and they need not come together:

1. objects known by address, not by number;
2. marks beside the objects, so that a collection does not touch the dead ones;
3. no sweep: a new object goes into the next gap between marks, by moving a pointer ("lazy sweep");
4. generations without moving: small collections leave old marks in place and trace only from new objects and older ones written to ("sticky marks").

**Result: take 2 and 3, leave 1 and 4.** On top of A they need no barrier, no change of `Value`, and no change where Blood code uses an object.

### By address: no

- **Blood does not allow it.** `MutPtr<T>.read` is refused for a type that is not `Copy`, and `Obj` owns lists. No function can return a place to write to (`-> mut T` is a syntax error). So
  `vm.objs[i]` cannot become a function that goes to an address: each of its 1,142 uses in 78 files (835 in 76 after the first steps of `feat/objects`) would become reads and writes of single words with `Unsafe`.
- What else holds an object as 32 bits: `Obj.proto` and `Prop.setter`, 10 fields of `Kind`, scopes in frames, handlers, module cells and realms, keys of shapes, inline caches, the lists of the marker, `Map<u32, …>` in messages, clones, JSON and profiles,
  and snapshots, which save numbers and would need every reference corrected. 944 comparisons with `NONE` go along, though some of these are for other tables. `Value` itself has room for 64 bits; `Kind.Closure` would grow by 16 bytes.
- **It gains nothing.** The model with numbers in place of addresses (address / 16) takes the same time to allocate and 2 to 12 ns more for a visit of three objects. A number in a table that does not move *is* an address.

### What was measured

`tools/heap-model/model.c` runs one program on each design: pairs of objects, a share of them kept in random fields of older ones, with real tracing, prefetching as in the engine, and a check of all values at the end. It is in C because Blood has no
prefetch, and the engine's marker, which is machine code, lives by it. ns for each object with collections, processor time, least of one to three rounds on a machine busy with other work: differences below 15 % mean nothing.

| Values, others alive, survive | Today | A | A + marks beside (2, 3) | the same, sticky (4) | D, cells of any size | D, sticky | B | C |
|---|---|---|---|---|---|---|---|---|
| 2, 20,000, 0.1 % | 26 | 14 | **8** | 10 | 5 | 8 | 6 | 4 |
| 2, 20,000, 5 % | 32 | 17 | **10** | 16 | 6 | 12 | 10 | 6 |
| 2, 20,000, 50 % | 36 | 15 | **10** | 32 | 6 | 23 | 27 | 19 |
| 2, 1 million, 0.1 % | 32 | 19 | **11** | 11 | 10 | 8 | 6 | 4 |
| 2, 1 million, 5 % | 34 | 21 | **12** | 22 | 10 | 14 | 11 | 7 |
| 2, 1 million, 50 % | 33 | 21 | **12** | 37 | 10 | 27 | 34 | 22 |
| 8, 20,000, 1 % | - | 34 | 38 | 25 | 22 | 21 | 15 | 10 |
| 8, 1 million, 50 % | - | 77 | 55 | 83 | 41 | 68 | 74 | 60 |
| longest pause, 1 million, 5 % | 53 ms | 33 ms | 12 ms | 0.1 ms | 11 ms | 0.1 ms | 0.3 ms | 0.1 ms |
| memory, 1 million, 5 % | 741 MB | 412 MB | 410 MB | 282 MB | 222 MB | 146 MB | 153 MB | 137 MB |
| visit of 3 objects, 1 million | 191 | 97 | 101 | 112 | 153 | 138 | 295 | 158 |

- Going through 25 MB in order costs hardly more than a nursery of 1 MB: the processor foresees it. Touching the dead is what costs, not leaving the cache.
- Sweeping A's slots in small steps, without marks beside them, shortens pauses to a quarter and saves no time (`LAZY=2048`).
- Wide objects need their values inside. With 8 values A has a second block, which must be found and given back, and marks beside the slots gain nothing in a small heap.
- Sticky marks lose from 5 % on: survivors break up the gaps, and what dies soon after is kept until the next full collection.

### What real programs do

Counted in the engine on this branch (`BODE_HEAP=log BODE_GC=8000`, `src/heap_trial.blood`); time from a sampling profile, one run each.

| | Express, warm | JSON server, warm | TypeScript compiler |
|---|---|---|---|
| Objects made | 162 a request | 94 a request | 0.97 million |
| Survive a nursery of 8,000 (compiler: 32,000 / 100,000) | 3.8 % | 1.5 % | **51 % / 51 %** |
| Older objects written to, for each small collection | 36 | 35 | 2,767 |
| More than 4 properties (Express: start included) | 8 % | - | 33 % |
| CPU time, bode / Node | 159 / 55 µs | 85 / 33 µs | - |
| Share of objects in all time: making, marking, sweeping, their blocks | about 14 % | - | 8 to 16 % |

- **A compiler keeps half of what it makes.** Every design with generations is slower there than A with marks beside the slots.
- **Allocation is not why servers are slow.** Were it free, a request of Express would take about 137 µs, 2.5 times Node's. The aim of 1.5 times cannot be reached with any heap. Going from A + marks to C would save about 2 % of a request, going by the model.
- An object costs the engine more than the model says (about 22 µs for 162 of them, with their lists), so ratios carry over, not nanoseconds.

### The write barrier

Not needed for the recommendation. Should servers ask for generations later:

- It is smaller than was thought. Of the 1,142 uses about 165 store something; `feat/objects` has them in a dozen functions of `object.blood`. To these come generators (20 places), maps, and 18 places in machine code that write a whole value, some only into new objects.
- `priv` does not help within a namespace: another file of `bode` may write a private field. From another namespace the compiler refuses it (`sealed_field_write`). So either the heap gets a namespace of its own, which makes a forgotten barrier an error of the
  compiler, or a lint forbids `vm.objs[…].(props|elems|kind|proto)` on the left of `=` and after `mut` outside `object.blood`.
- Machine code has no such guard. There only a mode helps that marks everything again after each small collection and compares, as `jit_check_marks` does for the marker.
- Objects are *not* found by a scan of the native stack today: that is done for names and functions, in tidy collections only. Objects that Blood code holds are safe through `vm.handles` alone.

## Recommendation

**A, then marks beside the slots with allocation through the gaps; not B, not C, no generations.** It has most of what can be gained at any survival rate, beats all designs with generations for the compiler, and a mistake is found by the tests there are,
as no rule is added that all of Blood's code has to keep. After that the time of servers has to be looked for outside the heap.

| Step | What changes | Places | Risk |
|---|---|---|---|
| 0. In A | The variables of a scope (a sixth of all objects of Express) and short arrays use the values in the slot, not only properties. `mark` is read through a function | `feat/objects` | as A |
| 1. Marks beside | A table of bits by number in place of `Obj.mark`. The sweep still visits all | 25 uses in 10 files, marker and sweep in machine code | low |
| 2. Owners | A second table of bits: slots whose death means work (a block, buffer, map, generator, `watched`). The sweep visits only those that are dead | `free_obj`, `jit_sweep`, whoever gives an object a block | moderate: a missing bit is a leak, or a number used again while a cache knows it |
| 3. Gaps | New objects go through gaps between marks; `free_objs` goes. The dead look alive until their slot is taken, so loops over all objects ask the marks | `alloc_with`, `jit_shared_alloc`, 6 loops, snapshots, debugger | moderate: run the suites with `BODE_GC=always,2000`, and with dead slots overwritten |
| 4. Measure | Then a second size of slot for objects of 5 to 12 values, still by number, if compilers are to gain more | open: a `Vec<Obj>` has one size | not known |
| 5. Strings | The same for `vm.strs`, whose sweep visits each string, too | `sweep_strs`, `jit_sweep_texts` | moderate |

Each step passes the suites by itself. **The first step after A is 1.**

Not done: a prototype in the engine. Before A every object with properties owns a block, so all dead objects are owners and steps 2 and 3 would show nothing. The counter on this branch passed no suites; it is not for `main`. The survival rates are from
two servers and one compiler, and the model knows neither strings nor other kinds of objects.
