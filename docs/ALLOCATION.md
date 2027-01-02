# Cheap objects

What an object costs, what was done about it, and what comes next.

## Where the time goes

Machine code makes objects without leaving, so what counts is memory. An object is a slot in one table, `vm.objs`, and found by its number. Making one writes two lines of cache
that were last used long before, so they come from slow memory. There are no generations: each collection marks all that lives, and `gc_threshold` grows with the heap to keep that in proportion.

So an object has to touch few lines when it is made, and best none when it dies.

## Built: values in the object

Until this, a slot took 144 bytes, and an object's properties were a second block of memory, with 32 bytes for each: key, flags, setter and value, though the shape knows all but the
value. Now a slot takes 128 bytes, two lines, and has room for three values.

- **Values.** The first three (`NEAR`) are in the slot, the others in a block of values only (`Obj.elems`), 16 bytes each. Three, not four, because number of properties, prototype, shape and flags
  are in the same line, so that reading a property of a small object touches one line.
- **Keys and flags** are in tables that the shapes own (`KeyTable`). Shapes along one line of added properties share a table. So every object with a property has a shape, dictionaries one of their own.
- **Accessors** with a setter are a pair in an object of kind `Accessor`; one with a getter only is just that.
- **Variables of scopes** lie like the values of properties. A scope with up to three has no second block.
- **Short arrays** made by machine code, up to three elements or empty, have their elements in the slot as well. `elems` then points into the slot, so the rest of the engine need not know. They
  move out when the array grows beyond that or gets a named property (`elems_out`), and the pointers are corrected when the table moves (`room_for_objs`).
- **Kinds that use `elems` for something else** and have more than three named properties keep the others in an object of kind `Values`. They are rare: an array with many named properties, for example.
- **The table** begins at a line of cache. A large one grows by `realloc`, which gives its pages other addresses and copies nothing.

All stores into objects go through some ten functions in `object.blood`. Machine code has its own in `jit_alloc.blood`, and `Vm.jit_value_of`, `Jc.value_in` in `jit_ops.blood`.

### What it brought

Least of three runs, taking turns, on a machine busy with other work: differences below 10 % mean nothing. Objects are made in a loop, one of 50 is kept, 20,000 are alive.

| | Before | Now | Node |
|---|---|---|---|
| `{ x, y }` | 26 ns | 15 ns | 12 ns |
| `{ a, b, c, d, e }` | 55 ns | 24 ns | 11 ns |
| `new P(x, y)` | 54 ns | 19 ns | 8 ns |
| `[a, b]` | 69 ns | 17 ns | 10 ns |
| `[]` | 93 ns | 15 ns | 7 ns |
| A closure with the scope it keeps | 201 ns | 44 ns | 13 ns |
| Memory of `{ x, y }` | 240 bytes | 128 bytes | 40 bytes |
| Memory of five properties | 360 bytes | 160 bytes | 64 bytes |
| Memory of a closure with its scope | 400 bytes | 256 bytes | 96 bytes |
| Longest pause, 400,000 records of three objects alive | 140 ms | 54 ms | 38 ms |
| TypeScript compiler, a small program: time | 1.51 s | 1.51 s | 1.31 s |
| The same: most memory | 496 MB | 356 MB | 214 MB |
| A request of Express, processor time | 136 µs | 130 µs | 61 µs |

- The compiler is no faster. Making and marking objects takes less time there, but finding a property by name in Blood code takes a step more (shape, table, key), and calls and stores of shared machine code took a little longer in the profile.
- Slower: what Blood code makes itself, as it writes all 128 bytes of an object: errors by a tenth, promises and `await` by 5 to 15 %. Start-up takes 1 ms longer.
- The table is of a program that keeps some of its objects, for which Node pays a write barrier. If nothing is kept, as in `tools/bench`, an object with one field takes 31 ns before, 13 ns now
  and 3 ns in Node, and a literal of three 20, 13 and 4.
- What was left of the time of a closure or `{ x, y }` was the sweep, and lines of cache that it emptied: the next section.

## Other designs, by a model

A program in C (`tools/heap-model` on the branch `trial/heap`) made the same reads and writes as each design, and a counter in the engine told what programs do. In short:

- **Objects by address, as V8 has them: no.** A number in a table that does not move is as good as an address, and Blood has no way to store into an object behind a pointer.
- **Generations: no.** Of what a server makes 2 to 4 % survive a nursery, but half of what the TypeScript compiler makes. There every such design is slower than marks beside the objects, and
  each needs a write barrier, which is a use after free wherever one is forgotten.
- **Marks in a table beside the objects, and new objects in the gaps between them: yes.** By the model 8 to 12 ns for an object instead of 14 to 21, at any rate of survival, and pauses of a third.
- Making, marking and sweeping objects is about 14 % of the time of an Express server ([SERVERS.md](SERVERS.md)). What else makes these slow has to be looked for outside the heap.

### Since then: 96 bytes

Values in objects take 8 bytes instead of 16 (`Cell`, "Values in objects" in `ARCHITECTURE.md`), so that the slot takes 96 bytes and what is beside it half of what it did. The numbers are in `LARGE.md`.

## Built: marks beside the objects, and new ones in the gaps

How it works is in [ARCHITECTURE.md](ARCHITECTURE.md), "The dead". A collection marks in a table of bits and touches nothing dead. New objects take the places without a mark, 64 at a time, whose dead give back what they
own just before they are written over. The rest is freed in slices.

- **No second table of owners.** The plan had bits for slots whose death means work. A forgotten bit there is a leak or a crash. But the slot is written to right after, so its line is needed anyway, and it can be asked itself.
- **Fetching ahead** is where the time of allocation went down: while the dead of one group are freed, both lines of the objects of the next are asked for (a quarter to a third less; without this the marks only moved the waiting from the sweep to the allocation).
- **Room for a million objects and strings from the start.** Until then the table was copied at each doubling, which took a fifth of the time of a program's first second. Address space costs nothing.
- **Places of objects that caches know are used last.** Each dead one used to outdate all machine code. Now its place waits until 8192 of them do, or the code is outdated for another reason: 15 % of the time of the TypeScript compiler.

Least of three runs, or medians of pauses, large programs and latencies, on a machine busy with other work. "Before" is `main` with the section above, linked strings and `await` in machine code.

| | Before | Now | Node |
|---|---|---|---|
| `{ x, y }` | 18 ns | 13 ns | 11 ns |
| `{ a, b, c, d, e }` | 31 ns | 28 ns | 11 ns |
| `new P(x, y)` | 24 ns | 15 ns | 10 ns |
| `[a, b]` | 21 ns | 14 ns | 12 ns |
| `[]` | 18 ns | 13 ns | 10 ns |
| A closure with the scope it keeps | 51 ns | 32 ns | 17 ns |
| Pause of a small server | 6.8 ms | 0.8 ms | 0.2 ms |
| Pause of Express | 13 ms | 1.5 ms | 0.6 ms |
| Longest stop between two collections of Express | - | 0.6 to 1 ms | - |
| Small server, 5,000 requests a second: 99th percentile | 16 ms | 7.6 ms | 9.6 ms |
| Express, 1,500 requests a second: 99th percentile | 31 ms | 12 ms | 16 ms |
| A request of Express, processor time | 122 µs | 103 µs | 75 µs |
| Most memory of Express | 115 MB | 114 MB | 96 MB |
| TypeScript compiler, a small program: time | 2.15 s | 1.73 s | 1.52 s |
| The same: most memory | 347 MB | 331 MB | 223 MB |
| ESLint | 0.34 s | 0.30 s | 0.27 s |
| Babel | 0.75 s | 0.69 s | 0.56 s |
| Prettier | 0.39 s | 0.38 s | 0.33 s |

- Latencies are after two seconds at that rate. When these were measured, a new kind of load meant two bursts of 5 to 10 ms in which machine code was made; how that is spread out now is in [SERVERS.md](SERVERS.md).
- A request takes a little less processor time (Express 103 µs instead of 122): the pauses are shorter, but objects were never what makes servers slow.
- **Slower**: `process.nextTick` by a seventh, `Buffer.alloc` by some 5 %. A buffer's memory is given back at a stop, when its lines have left the cache, and objects made by Blood code are not fetched ahead.
- **Few but large values** (strings, lists, buffers of megabytes) are freed at once. In slices they took up to half as much memory again.
- `tools/bench` takes the shortest of short samples, and before this many of them had no collection in them. Now each allocation pays its share, so small objects look no faster there. Averages show it.

## Taking a place in a running server

January 2027. A loop that makes nothing but objects needs 2 ns (AMD 9V45) to 5 or 6 ns (Intel) to free 64 dead ones, ask for the next 64 (`group`, `next group`) and take a place (`alloc`). In `graph` it is 7 ns on that AMD and
11 to 16 on three kinds of Intel, in `nest` 7 and 12 to 17: 7.5 to 9 and 4.4 to 7 % of a request, sampled with `BODE_JIT=ops`. A request makes 1,746 objects in `graph`, 432 in `nest`, 343 in `shop`, 207 in `notes`
and 3,740 in `pages`; one of 11 has a block of memory of its own. The code is the same, so the rest is waiting. What a loop must have to show it:

- **Much different code.** With 800 functions that take turns `alloc` rises from 1 to 2.5 ns to 4 to 9, as in the servers or more: it is called from code that is not in the cache.
- **Other memory in between**, here and there, 3,500 lines for 800 objects. `group` rises from 2.3 to 4 ns on an AMD 7763, from 2.5 to 5 on an Intel 6975P. (That memory has to be written to once: pages that were only read are all
  the same page of zeros, and nothing leaves the cache. One test was worthless for that reason.)
- Blocks, maps and buffers of the dead are another 2 to 4 ns an object, 1.1 to 2.4 % of a request, in which nothing stands out.

Tried and left:

- **Asking for places one by one.** `group` asks for up to 128 lines at once. Instead, whoever took a place asked for the one 64 further; 2 to 10 % of these were not taken then. In a loop with 800 functions and other memory the whole
  took 3 % less time on an Intel 6973P, and 7, 2, 1 and 0 % less on four AMD machines. But `alloc` and `group` together only fell from 7.1 to 6.5 ns there, which is 0.4 % of `graph`, and in the bare loop
  AMD lost: 9 % on a 9V45, in each of six pairs, 1 and 2 % on two 7763 (a 9V74 won 2 %, Intel 11). `graph` and `nest` were not measured with it. Branch `wip/ask-ahead`, with the loop (`tools/bench/alloc_loop.cjs`).
- **Large pages for the table of objects and the heap.** In a server 2 to 14 of 84 MB lie in pages of 2 MB, as `pages.blood` asks too late for what was used before. So another process merged the pages of running servers
  (`process_madvise` with `MADV_COLLAPSE`). The first test, on four machines, gave 4 % less processor time in `graph` and `nest`. That was noise: the second, with 20 rounds instead of 12 on five machines, gave -0.4 ± 0.8 % and +1.3 ± 0.7 %, with
  2 to 20 % more memory at most. Two copies of the same binary differed by up to 8 % in the first test and 6 in the second.

## Next

- **Marking** is what is left of a pause: 0.7 ms for a small server, 1.1 ms for Express, 35 ms in the TypeScript compiler with 330,000 objects alive. Only marking in steps would change that, and it needs a write barrier.
- **Strings** take a slot, a block of memory and a visit when they are swept. Long texts are joined and cut without copies ([STRINGS.md](STRINGS.md)), short ones are not.
- **Fetching ahead for objects that Blood code makes**: buffers, errors and promises, as machine code does it for its own.
- **A second size of slot**, for objects of 4 to 12 values, if compilers are to gain more: a third of theirs have a second block.
