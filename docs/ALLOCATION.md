# Cheaper objects: a proposal

Not built. This says what an allocation costs today, which designs would change that, what a prototype measured, and what each would risk.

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
takes as long as bode does suggests that the others are about right, too. These are upper bounds for programs: making, marking and sweeping
objects is about 18 % of the time that an Express server spends outside the kernel (14 % of all its time), a third together with strings and what `malloc` and
`free` do for native functions ([SERVERS.md](SERVERS.md)), and hardly any of that of numeric code.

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

What V8 does. All of Blood's code would have to find objects through handles instead of numbers: that is another engine. Not recommended; B gets most of it.

## Recommendation

A, by steps, and B only if servers and compilers still spend much of their time in allocation afterwards. Strings gain from neither: their units would need a nursery of their own.
