# Cheap objects

What an object costs, what was done about it, and what comes next.

## Where the time goes

Machine code makes objects without leaving, so what counts is memory. An object is a slot in one table, `vm.objs`, and found by its number. Making one takes a number
from a list and writes to lines of cache that the collector emptied long before, so they come from slow memory. A dead object costs as much again: the sweep visits
each slot and puts its number back into the list. There are no generations: each collection marks all that lives, and `gc_threshold` grows with the heap to keep that in proportion.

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

NUMBERS

## Other designs, by a model

A program in C (`tools/heap-model` on the branch `trial/heap`) made the same reads and writes as each design, and a counter in the engine told what programs do. In short:

- **Objects by address, as V8 has them: no.** A number in a table that does not move is as good as an address, and Blood has no way to store into an object behind a pointer.
- **Generations: no.** Of what a server makes 2 to 4 % survive a nursery, but half of what the TypeScript compiler makes. There every such design is slower than marks beside the objects, and
  each needs a write barrier, which is a use after free wherever one is forgotten.
- **Marks in a table beside the objects, and new objects in the gaps between them: yes.** By the model 8 to 12 ns for an object instead of 14 to 21, at any rate of survival, and pauses of a third.
- Allocation is about 14 % of the time of a server. What else makes these slow has to be looked for outside the heap.

## Next

| Step | What changes | Risk |
|---|---|---|
| 1. Marks beside | A table of bits by number in place of `Obj.mark`, which is only used through `is_marked` and `set_marked` | low |
| 2. Owners | A second table of bits: slots whose death means work (a block, buffer, map, generator, `watched`). The sweep visits only those that are dead | a missing bit is a leak, or a number used again while a cache knows it |
| 3. Gaps | New objects go through the gaps between marks, and the list of free numbers goes. The dead look alive until their slot is taken, so loops over all objects ask the marks | run the suites with `BODE_GC=always,2000`, and with dead slots overwritten |
| 4. Strings | The same for `vm.strs`, whose sweep visits each string, too | as 3 |

Steps 2 and 3 only pay since most small objects own nothing any more.
