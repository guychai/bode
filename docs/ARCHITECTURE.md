# bode architecture

bode is a JavaScript engine plus (later) a Node.js 26–compatible runtime, written entirely
in Blood v0.0.28. This page covers how the engine fits together and the Blood details that
are easy to get wrong.

## Pipeline

```
source bytes ──lexer.blood──▶ tokens ──parser.blood──▶ Ast ──compiler.blood──▶ FuncProto[] ──interp.blood──▶ result
```

| file | role |
|---|---|
| `lexer.blood` | Tokens (`TK_*`, punctuators `P_*`), strings/templates/regex/numbers, `StrPool` for parser names |
| `ast.blood` | `enum N` node kinds; flat `Ast { nodes, lists, funcs, classes, pool }` with `List {start,len}` |
| `parser.blood` | `parse_program(src, is_module, force_strict) -> Ast`, including early errors |
| `bytecode.blood` | `enum Op`, `FuncProto`, `Script` |
| `compiler.blood` | AST to bytecode: scopes, captures, finally lowering |
| `compile_destructure.blood` | Destructuring patterns (compiler and runtime halves) |
| `compile_eval.blood` | Direct/indirect eval, global declaration instantiation, tagged templates |
| `scope_dynamic.blood` | `with` and sloppy-eval scopes, name references, completion values, Annex B functions, mapped arguments |
| `parse_early.blood` | Early errors about redeclared names |
| `parse_order.blood` | Which error is the first in a text that is refused |
| `value.blood` | `Value`, `PropKey`, `Prop`, `Kind`, `Obj`, the `Io` service bundle |
| `vm.blood` | `Vm` state, atoms, object model ([[Get]]/[[Set]]/[[DefineOwnProperty]]/…), errors |
| `convert.blood` | Abstract ops: ToNumber/ToString/ToPrimitive/equality/number formatting |
| `decimal.blood` | Decimal digits: the shortest that mean a number, so many as are asked for, and the number that digits mean; `power_tables.blood` (made by `tools/gen_powers.mjs`) has the powers of ten for that |
| `interp.blood` | Calls, frames, the `exec` loop, iterators, operators |
| `gc.blood` | The collector: when, and what is reachable |
| `heap.blood` | Places for objects, and what becomes of the dead |
| `tidy.blood` | Collecting compiled code, atoms, symbols and what is keyed by them |
| `kept_code.blood` | Compiled code that is found again by its text |
| `strings.blood` | Interning, views of strings (`vm.chars`), appending without copying |
| `object.blood` | Where the parts of an object lie: values of properties, accessors, short arrays |
| `shape.blood` | Object shapes with their tables of keys, and inline caches |
| `epochs.blood` | The numbers by which caches and machine code learn that something has changed, one for each group of realms |
| `fuse.blood` | Fused instructions |
| `names.blood` | Names used by each function, for capture analysis |
| `late.blood` | Captured variables that are registers all the same: a function gets a scope of its own with their values |
| `infer_names.blood` | What traces, profiles and coverage call functions without a name (`exports.run`), after V8's rules |
| `defer.blood` | Functions compiled at their first call |
| `name_index.blood` | Finding texts by hash: the names of the VM, and those of a source |
| `key_lists.blood` | `Object.keys`, `values`, `entries`, `assign` and `for…in` for ordinary objects, by shape |
| `lists.blood` | Memory for the lists of new arrays, and copying from one to another |
| `raw_iter.blood` | Going through arrays, typed arrays, sets, maps and strings without an iterator object |
| `b_sort.blood` | The sorts of arrays and typed arrays; they call the comparator in the same order as V8 |
| `pages.blood` | Short stops between collections, room for the tables, large pages for programs with a large heap |
| `stand_in.blood` | JavaScript that stands in for `forEach`, `map`, `sort` and others that call back |
| `realm.blood`, `b_shadow.blood` | Realms and switching between them; `ShadowRealm` |
| `builtins.blood` | Realm setup, native dispatch, global functions, helpers for defining built-ins |
| `b_*.blood` | Built-in modules (object+function, array+error, string, number+boolean+symbol+math) |
| `proxy.blood` | Proxy exotic objects: the 13 traps with invariant checks, `Proxy`, `Proxy.revocable` |
| `bigint.blood` | BigInt heap (`vm.bigints`; less than 64 bits lie in the cell itself, others in memory for words that is used again: `vm.small_value`, `vm.big`) and BigInt abstract ops |
| `limbs.blood` | Numbers without a sign as words of 64 bits: sums, products (Karatsuba from 32 words), squares, division by an inverse that is calculated once |
| `big.blood` | `Big`, a number of any size with its sign, for the engine and the library; the operators with a place for the result (`words_op`); texts |
| `bigint_halves.blood` | Division, texts and parsing of large BigInts by halves, on top of the multiplication of `limbs.blood`; `tools/bigintfuzz.mjs` compares them with Node |
| `b_math.blood` | `Math.sin`, `log`, `cbrt`, `hypot` and the others that are calculated in steps, after fdlibm |
| `b_bigint.blood` | `BigInt` constructor and prototype |
| `b_iterator.blood` | `Iterator` global, iterator helpers (native state machines, `Kind.IterHelper`) |
| `regexp_parse.blood` | RegExp pattern parser (all modes, early errors) and range-set helpers |
| `regexp_exec.blood` | RegExp compiler to matcher bytecode and the backtracking matcher |
| `b_regexp.blood` | RegExp built-ins and the RegExp halves of the String pattern methods |
| `b_buffer.blood` | ArrayBuffer, the byte store (`vm.bufs`), raw element load/store and numeric conversion |
| `b_typed.blood` | Typed array exotic semantics (`ta_*`), `%TypedArray%` and its constructors |
| `bytes.blood` | Filling, comparing, searching, turning round and converting many elements at once |
| `b_dataview.blood` | DataView |
| `unicode_tables.blood` | Generated by `tools/gen_unicode_tables.mjs`: property, case and ID tables |
| `parse_module.blood` | Module early errors (duplicate/undeclared exports, import conflicts) |
| `compile_module.blood` | Module environment, import/export entries, init and body protos |
| `module.blood` | Module records: loading, linking, evaluation, namespaces, `import()`, `import.meta` |
| `module_host.blood` | Host hooks: resolve a specifier, load a key, fill `import.meta` |
| `main.blood` | CLI: `bode [--module] [--strict] file.js` (`.mjs` implies `--module`) |

## Values and heap

- `Value` is `Copy`: `Undef | Null | Bool | Num(f64) | Str(u32) | Sym(u32) | Obj(u32) | BigInt(u32) | Empty`.
  The u32 values index into `vm.strs`, `vm.syms`, `vm.objs` and `vm.bigints`. `Empty` is internal only: an array hole, a TDZ binding, or "done".
- Strings are UTF-16. Read them through `vm.chars(s)` (a view) and `vm.str_len(s)`: the units may be elsewhere (see "Strings"). **Atoms** are interned strings,
  usable as property keys. Well-known atoms `A_*` (vm.blood) are interned
  first, so each constant equals its id. Use `vm.intern_str("x")` for other names that Blood code knows: those are never freed. Atoms made with
  `vm.intern` go when nothing refers to them any more (see "GC").
- `PropKey = Atom(u32) | Sym(u32) | Idx(u32)`. A canonical array index always uses `Idx`. Use
  `vm.key_of_str` and `vm.to_property_key` to canonicalize.
- `Obj { shape, extensible, mark, watched, class, proto, count, vals: [Cell; 3], kind, elems }` takes 96 bytes. `proto` is a number
  (`vm.proto_at` gives the value). **Properties** are in two places: the *values* in the object, the first three (`NEAR`) in `vals` and the others in `elems`; the
  *keys and flags* in the table of its shape. Reach them by place, through the functions of `object.blood`: `prop_value(o, i)`, `prop_key`, `prop_flags`, `prop_at` (a whole `Prop`),
  `set_prop_value`, `push_prop`, `remove_prop`. A **`Cell`** is a value in 8 bytes, only for `vals` and `elems`: `Cell.of(v)` and `c.get()`, `cells_of` and `values_of` for lists; everywhere
  else a `Value` takes 16. `Prop.flags` uses `F_WRITABLE|F_ENUMERABLE|F_CONFIGURABLE|F_ACCESSOR`.
- Kinds that use `elems` for something else (`keeps_list`: arrays, bound functions, promises, …) have an object of kind `Values` in the third value once they have more than three
  named properties. It holds that value and all after it as if they were its own (`value_home`). Its shape is shared like any other; machine code
  finds the value through the list (`AT_LISTED`, and `LISTED` in the table of properties).
- The value of an accessor is its getter, or an object of kind `Accessor` with getter and setter when there is a setter. `prop_at` and `prop_getter` take it apart; `prop_value` does not.
  Such a pair keeps both in its own `vals` and has neither names nor a shape. It belongs to one property and is never changed: a new getter or setter means a new pair (`new_pair`). What goes
  through all objects has to pass over it before it asks for properties.
- `Kind` carries per-object state (Array `len`, Closure, Native{id}, Bound, Env,
  Primitive wrapper, Error, Map data, iterators, Promise, Generator, Proxy, buffers, …).
  Arrays keep dense elements in `Obj.elems`. Sparse elements, or elements with non-default flags, are properties. The variables of an environment
  lie like the values of properties, but it has no shape.
  An array that is not filled from its start goes the same way as one that is: if its length was said before (`new Array(n)`), the list reaches as far as the first element,
  and elements that had become properties, as they came far behind the others, move to the list as soon as it takes no more room than they do (`gather_elems`). Machine code makes one with room for the length
  that it is given each time, up to `BLOCK_CAPS` (`jit_array_of`), and fills it from its end or here and there as well (`jit_shared_key`).
  A way of its own for loops that fill such an array from 0 was left out after a count: of 21 large programs and servers most make fewer than 50 of them in a run, sass the most with 283. Only immutable and its like would gain.
- **Indexes of plain objects are properties**, each with a place in the shape. To keep them in a list, as arrays do, once there are 32 (a kind of its own) made 1,000 of them 6 to 8 times as
  fast to fill, 3 times as small, and multiplying numbers of 148 digits as jsbn does 2.3 to 2.8 times as fast. But after two repairs fresh objects with 5 to 20 indexes, of which programs make far more, still
  took 2 to 13 % longer on two processors of AMD (on two others hardly), and the interpreter 2.5 % longer for a program full of lists: each place that adds or reads an index has one question more. And `for…in` over 100 dense
  indexes took 21 to 29 ns a key with the value read, instead of 10 to 13 (Node 16 to 18): names that are in no shape have to be looked at one by one.
- New arrays with up to three elements have them in `vals`: `elems` points there, with a capacity of 0. Before such a list grows, call
  `vm.elems_out`; before `vm.objs` may move, `vm.room_for_objs`. Blood takes such a list for a constant: `store_elem` gives it memory of its own first, so
  those who fill a new array use `fill`.
- Ordinary objects with four to six values, and scopes with as many variables, have those after the third in the part of `kind` that these two kinds do not use (`JitLayout.o_near`), in the same way, where
  machine code made them: a block of memory for each took as long as the object. `Vm.store_kind` moves them out first. Machine code may rely on that room (`CA_OPEN`) only until the interpreter did
  something, as `vm.objs` may have moved: then `elems` of an object without values there is an address from before.
- A native that knows how many elements its result has makes it with `vm.array_of(n)` and writes them with `fill`, `fill_all` or `copy_elems` (`lists.blood`): the memory
  is what a dead list left. `vm.new_array` does that for a list of values. Never collect them in a `Vec` first.
- Intrinsics live in `vm.intr[I_*]`. Use `vm.proto_of(I_X)` to get one as a `Value`.
- **The `prototype` of an ordinary function is made when somebody asks for it**, as V8 does: most never are, and the object with its `constructor` took as long as the function itself. Until then the property is
  there, with the flags `F_UNMADE` and no value, so names, order and count are right. `get_own_desc` and `get_with` make it (`settle_prototype`), and so does whoever changes it (`settle_lazy`). It gets another shape by
  that, so caches and machine code know none (`locate_for`). When two functions of the same code were asked (`FuncProto.asked`), the next ones get theirs at once, as constructors made in a loop do. Whoever
  reads flags or values of properties by place has to ask `is_unmade` first. Generators, async generators and classes have theirs from the beginning.

### Strings

`JsStr.at` says where the units of a string are, and `src/strings.blood` begins with how that works:

| `at` | The units |
|---|---|
| `[NONE, _]` | its own, in `own`. The second word notes how they came about (`WAS_LINKED`, `WAS_JOINED` to `WAS_GROWN`), or the name with this text (`NAMED_FROM`) |
| `[b, 0]` | the first `len` of buffer `b` (`vm.str_bufs`), which other strings may share and extend |
| `[s, t]` | a *link*: those of string `s`, then those of `t`. Nobody has read it yet |
| `[s, PART_OF + i]` | a *part*: `len` units of string `s`, from number `i` on. `s` is neither a link nor a part |

- **Reading changes the string.** `vm.chars` puts a link together (`make_flat`) although `vm` is not `mut`: only what vectors of the heap hold is written there,
  never a field of `Vm` itself, as Blood's compiler may keep those in registers. What was put together is counted in `vm.flat_units`, and `count_flat` adds
  it to `vm.allocs`. As this takes memory and raw addresses, functions that read strings declare `needs { Units }`, or `Io`, which contains it.
- **Texts that branch** (`x + 'a'` and `x + 'b'`): the first join copies `x`, or appends to it in its buffer, the next ones are links to `x`, from 256 units on (`SHARE_FROM`: programs that keep shorter texts and read them later would pay up to 40 % more). That something was added to `x`
  before (`WAS_BEGUN`, or more in its buffer) shows that many texts begin with it. Other joins of less than 512 units are copies, as most of these are read soon. If such a link is read or
  gets longer, `x` is copied for the next ones again (`WAS_READ`), as both would cost more than the copy. So a link can be short; a sum
  that goes on (`x + 'a' + c`) copies, to write on behind its copy.
  A link keeps `x`. Where only the second of two such texts is kept, and thousands of them are read long after they were made, all the `x` are still there when the texts get units of
  their own, until the next collection: up to half more memory for that moment. Read at once it is as much as with copies, and never read less than half where several texts are kept.
  Joins of texts below 256 units, which are most, must meet none of the questions about links: their length is asked first, also that of the second one, as no link is shorter.
- **What the ends decide leaves a link as it is.** `<`, `===` and their like first compare the first pieces of both strings (`order_of_starts`, `jit_shared_starts`), and
  `startsWith`, `endsWith`, `at` and `slice` look into the first or last one (`Vm.near`) if that suffices. They go down 32 links, and more only in huge strings: a program that joins and compares in
  turns would else have a longer way each time. Reading in the middle puts the string together, as who does it goes on there.
- **Nothing here is recursive.** A chain of a million links is put together, marked and freed in loops: the shorter half of a link goes by a call, the longer one in the
  loop, so there are at most as many calls inside each other as the length has bits.
- **The collector** follows links and parts after all other marking, in one pass over `vm.str_links` from the newest to the oldest (`mark_links`). That suffices since what
  a string refers to is always older than the string. A new way to make links must push them there, in this order. When a text is only kept by parts of less than a
  quarter of its length, these get copies and the text goes.
- **The room of a buffer** is there so that a text can grow without being copied each time: a full buffer gets twice its room (`reserve_buf`). But most texts get something short at
  their end once and never again, so a text that becomes a buffer only gets an eighth more (`to_buffer`), and collections give room back (`trim_buf`): what is more than the living text
  again, and all of it once the text has not changed from one collection to the next. Room counts towards the next collection and for the limit of the heap like text does.
  `tests/smoke/joined_memory.js` bounds what such texts take. What such a change does to memory shows in the mean over texts from one length up to twice that, not in one length:
  each way of growing suits some lengths.
- **Sums go on in place.** Nobody but the next `+` has the text of `a + b` in `a + b + c` or in a template, so machine code writes `c` right behind it instead of making a string for
  each part. The compiler marks such additions (`Op.AddPart`: `SUM_OURS` for one whose left operand is a sum itself, `SUM_GOES_ON` for one whose result is), and
  `WORDS_LAST_JOIN` names the string that such a join made last, if only the one who asked for it has it. A string that somebody else may get (a remembered join, an operand that is the result as
  the other one is empty) must never be noted there. `tests/smoke/join_chains.js` holds on to what goes between in all ways there are.
- **So does the text in a variable.** With `r += x` or `r = r + x + y` as statements, where no other function sees `r` and `x` does not read it, the text in `r` stays the same string and
  grows: how programs escape HTML, for one. The compiler marks these additions (`SUM_STAYS`, with the number of the variable), and `Compiler.sums_up` says which they are. That nobody else has the
  string is known only while machine code runs: `WORDS_SUMS` names the strings that such an addition made. Every other read of the variable (`JitFun.shares`) forgets them, unless it only looks at the
  length or compares, and so do the way into machine code, `Vm.concat` and collections; then the next addition makes a new string. So **whatever new way reads a local without `Op.GetLocal` has to call
  `Jc.shares_text`**. The interpreter never writes behind a text and needs to know nothing. Where the variable is not read again (`return r + x`, `SUM_LEAVES`), the last piece goes in there as well.
- **And the text in a variable that functions share**, as in `const push = (s) => { out += s; }`: `SUM_SHARED`, only where what is added is a constant, another variable or a sum of these, so that nothing runs between the
  read and the addition, and not in modules or where `eval` may read it. One such string at a time is known (`WORDS_SHARED_SUM`). As any function may read the variable, each read of any variable of a scope in
  machine code forgets it (`Vm.jit_shares_out`), but for the reads of the addition itself (`JitFun.outs`), and so does the interpreter when it begins or goes on after machine code
  (`Vm.forget_shared_sum`). **Whatever new way reads a variable of a scope has to do that too.** `tests/smoke/shared_texts.js`, pattern 167.
- **A sum with an empty text is the other text itself**, no copy. With `a` empty, `a += b` gives `a` the string that `b` has, and the read of `b` forgot nothing, as it was for the addition. So a sum that gives its right
  operand forgets what was known (`jit_shared_concat`, `add_texts`), or the next `b += x` writes into `a` too. `tests/smoke/sums_alias.js`, pattern 169.
- **Pieces without a string.** `slice`, `substring` and `substr` whose result is the second operand of a sum are done together with it (`jit_shared_sum_piece`): the units go from where they are right behind the sum,
  or with a short first operand into the new string. `tests/smoke/growing_texts.js` and pattern 166 of `jitfuzz` have both, with others that hold on to what was there before.
- **Pieces at the end of a text**, as in `s += c` in a loop, have a short way before all others in machine code (`jit_append_few`): if the text ends its buffer and that has room, there is only a
  new string with the same buffer (`tests/smoke/pieces_added.js`).
- Machine code makes, reads and puts together all of these itself (`jit_text.blood`: `text_units`, `jit_shared_flat`, `jit_shared_concat`, `jit_shared_slice`). There are
  links and parts before there is any machine code, so a JIT that cannot read them (`vm.jit.flat == 0` after `jit_setup`) turns itself off.
- A block of units made in machine code has to have one of the sizes that Blood uses (`room_for`), since Blood finds out from the capacity how to free it.
- The first 256 characters have one string each (`Vm.new_char`), which machine code finds in `vm.jit.words`.
- Who needs all characters at once, as `[...text]`, `Array.from(text)` and `new Set(text)`, gets them as a list from `Vm.plain_values`, which does the same for arrays, sets, maps
  and their iterators. It gives none if going through the value could run code of the program; then the steps of the iterator are taken.
- **Arrays that become a text** (`join_elements`): a text alone in its array is itself, neither copied nor put together, as in Node. If all elements are texts, their
  lengths are added first and the characters written once. Elements of a million characters and more are linked to the rest as `+` does it, not copied.
- **Very long texts**: two of about one length are linked without room for more behind the first, and the link counts for the collector when it is made. Put together it takes much
  memory at once, and what is dead has to be gone before that. `repeat` makes a long text of such links.
  A few looks into the middle of one go down to the piece that has the characters (`Vm.look_inside`); only who looks often has it put together.
  When something short comes to its end afterwards, `realloc` moves its pages (`Vm.resize_buf`) and copies nothing. What stays is the size of a character: always two bytes, where V8 takes one
  if all of a text are below 256. So `'x'.repeat(2 ** 28) + 1` takes 540 MB once it is read, and 300 MB in Node; until then neither takes any (`tests/smoke/long_texts.js`).
- What lies on the native stack is taken for texts in use (`pin_stack`), also what an instruction left there that ended long ago. So a text or two that nobody has any more can
  live on until such an instruction runs again: with texts of 100 MB that shows.
- `tools/jitfuzz.mjs --texts` makes programs that mostly join, cut and read strings.
- `tests/smoke/strings.js` compares strings that are links with the same ones put together, and both ways to take things apart.

## What makes it fast

**The build's profile.** `tools/build.sh` gives the compiler `tools/bode.profdata`: how often each block of bode's own code ran while it did what programs do. Hot code lies together
then, and what is called most is inlined. Large programs spend about half their time in such code and are 4 to 12% faster for it. `tools/profile.sh` makes the file anew, in about ten
minutes: seven for a bode with counters, three for what it runs, which is the programs and tools of `tests/packages`, larger ones and servers (`tools/profile/large.mjs`), the smoke tests and
the benchmarks. Each of them counts the same, however long it runs. Otherwise the few longest loops decide what is hot, and what every program does once, being loaded, passes for cold.
Add a kind of program there rather than a larger one. A function that has changed since is built without a profile, which is never wrong, only slower.
The build says how many (`stale fn(s)`): with a new profile that must be next to none. In January 2027 it was some 370 each time, among them the parser of expressions and half of the
interpreter, as `tools/profile.sh` counted with another version of Clang than `tools/build.sh` builds with: each simplifies functions in its own way before it counts.
Compare speeds only between builds made the same way.

**Old systems.** The binary starts wherever Node's does, with glibc 2.28 and newer, whatever it was built with. A linker takes the newest version of each
C function that it finds, so a build on a new system asks for that system's: `fmod` of 2.38, `pthread_create` of 2.34. `tools/glibc.sh` therefore gives it libraries
that have nothing but names, those of `tools/glibc/symbols.txt` in their oldest version, and a start of our own (`start.s`), as that of new systems needs glibc 2.34: it runs the
initialisers itself, and has `fstat`, `lstat`, `atexit` and `pthread_atfork`, which old systems have only in a part that is linked in. The functions behind the names are still the system's, so nothing is
slower, and a function that is not in the list is an error of the linker. What glibc has only since 2.29 is asked of the kernel (`getdents64`, `pidfd_open`), or looked
for while bode runs: without `posix_spawn_file_actions_addchdir_np` a child that starts in a folder is made with `fork`. `tools/oldtest.sh` starts the binary in containers of old
systems, with the smoke tests and the addons, and looks at the versions that it asks for.

**Old processors.** The binary needs x86-64-v2 (SSE4.2 and POPCNT, about 2009), where Blood would make it for v3 (AVX2 and BMI2, about 2013); Node 26 starts on still older ones. What is worth
newer instructions is machine code that asks the processor first, of our own (`Vm.cpu_features`) or in Blood's library; Blood keeps `@target_feature` and `cpu_has` to its own library. The compiler of WebAssembly stays off without BMI2 and LZCNT.
Whoever writes an emitter of such instructions asks `Vm.has_avx2` first, or for what it needs (`Vm.cpu_features`), and has another way without: the entry of a function with many locals clears them by 32 bytes or by 16.
`BODE_JIT=narrow` takes that other way on any processor. Careful with `tzcnt` and `lzcnt`: processors without them compute something else, and say nothing.
`tools/build.sh` says `BLOOD_CPU=nehalem` and not `x86-64-v2`. That is the same level, but by the second name LLVM turns rotations into `shld`, which is slow on AMD: SHA-512 took 2.3 times and
SHA-3 2.1 times as long as in a build for v3. By the first it writes `rol`. Measured in December 2026 on GitHub's machines (Intel, Zen 4 and Zen 5), a build for `nehalem` against one for v3, in turn and both with the profile:

| | Time for v2, v3 = 1 |
|---|---|
| `programs.mjs`, `servers.mjs`, nearly all of `run.mjs` | 1.0, within chance |
| SHA-256, AES in GCM and CBC, which ask the processor | 1.0 |
| JSON, UTF-8, decoding hex and base64, zlib, MD5; RSA, ECDSA, Ed25519, ML-KEM | 0.9 to 1.1 |
| SHA-3, BLAKE2b, ChaCha20 | 1.1 to 1.35; since then SHA-3 takes 0.9 of the time it took, and ChaCha20 as machine code of our own (`crypto_chacha.blood`) 0.6, on one Intel machine |
| encoding base64, Camellia, ARIA, SM4 | 1.1 to 1.55; since then base64 takes 0.6 to 0.75 of the time it took, on the same machine |
| SHA-512 | 1.35 on Intel, 1.5 to 2.0 on AMD; as machine code of our own (`crypto_sha.blood`) 0.9 to 0.95 |
| comparing buffers, `indexOf` of buffers and strings, encoding hex | 1.05 to 2.0; since they take 16 bytes at a time, 0.85 to 1.2 |
| gzip, which looks for equal bytes | 1.0; since then 0.7 to 0.8 |

What the compiler adds from elsewhere must be as old: conversions of half-precision numbers came from the `libgcc` of the building system, which some systems build for v3, so they are our own (`half_bits`, `half_value`).
`tools/cputest.sh` looks at all instructions of the binary, and starts it on an emulated Nehalem.

Measured again on 2027-01-01, with all that the table has as machine code of our own in both builds (run 53189796160; EPYC 9V74 and two Xeons). `programs.mjs`: +0.2 % and -0.1 %, where a copy of one and the same binary
was off by as much; `servers.mjs` and `apps.mjs`: within chance. Cryptography with the processor's instructions or machine code of our own, JSON, base64 and zlib: 1.0 to 1.08. What still takes longer, on the EPYC: searching a
megabyte for one character 1.4 to 1.6 (10 µs more), Camellia and ARIA 1.34, BLAKE2b and SM4 1.2, hexadecimal digits 1.1.

**What one installs.** `tools/pack.sh` lays out a build as Node's tarballs are, so that what knows those knows this. `bin/node` is the program and `bin/bode` the link: `process.execPath`
is the file behind all links, npm and others look at its name, and `npm install -g` goes to the folder above it. `process.config.variables.node_prefix` is that folder as well, and with
`use_prefix_to_find_headers` node-gyp takes the headers there without asking the network, as long as `include/node/node_version.h` has the version of `process.version`; from a bare `./bode` it fetches them
as before. The headers are Node's own, but not those of OpenSSL: an addon that calls it would be compiled and then not load. npm is the version that comes with this Node, unchanged from the registry.
Both are fetched and have to have the sums in the script. The same build and commit give the same bytes. `tools/packtest.sh` works with the tarball in containers of an old and a new system without network,
and does the same with Node's own, whose output has to be the same.

`node tools/bench/run.mjs [names...] --bin ./old --bin ./bode` compares binaries (CPU time, minimum of
several runs, taking turns), `tools/bench/programs.mjs` does so with real programs, which mostly load code. Measure before and after a change to anything below.

Two builds differ by about 2 % although they do the same, as the code lies elsewhere: a build in which the new way was never used was 2 % faster in `pages`, in both of two copies and far outside of what the
copies differed by. Copies of a binary show the noise of the machine, not this. So a gain below about 3 % needs a second pair of builds, for example with a function that nobody calls added to both, or a
count of instructions, which does not depend on where the code lies. And first make sure that the new way is used at all: `BODE_JIT=log` says how long the code is that was made.

`tools/bench/builtins.mjs` says what a call of each built-in function costs, and with what programs call (`--calls`) what they lose by it. That is an upper limit: in a small program of its own a function that allocates
is two to four times as fast as in the list, where it follows 600 others in the same process.

- **Code** of all functions is one vector, `vm.code`; `FuncProto.code_at` says where a function starts.
  `exec` handles the frequent cases of the frequent instructions itself, without calls that can fail, and
  leaves everything else to `exec_op`. An instruction handled in both places has its full meaning in
  `exec_op`; `exec` may only take a case where the result is the same. `Op` must stay at 16 bytes.
- **Places of errors** are those of V8, which notes a place only for some instructions. A call of a name that there is not is thus reported at the place noted last (`Compiler.mark`, `Compiler.at_mark`):
  `x = [1, nope()]` at the statement, `f(1).x(nope())` at `x`. Behind a call, a property is reported at its dot. `tests/smoke/error_positions.js` has 420 of them.
- **Fused instructions** (`fuse.blood`): the first of a frequent sequence is overwritten with one that does all
  of it. The others stay in place, so jump targets and positions keep their meaning.
- **Inline caches** (`shape.blood`): a property instruction that runs a second time turns into one with a cache
  of the object's shape. Whoever changes properties, `proto` or `extensible` has to use `push_prop`,
  `remove_prop`, `set_flags`, `put` or `change_proto`. Storing a value (`set_prop_value`) is free where `flags & F_STORE == F_WRITABLE`.
  Every object with a property has a shape. Shapes along one line of added properties share a table of keys; each knows how many are its own. A dictionary, and a
  prototype that changes, has a shape and a table to itself, changed in place. An object becomes a dictionary with its 129th property (`SHAPE_PROPS`), unless its last ones are
  indexes that go on one by one below 1024: machine code finds such a run by the object's shape in one table (`Vm.enter_run`), whatever the index.
  Deleting from an object with more than 24 properties (`PROPS_LINEAR`) moves nothing: the key becomes `SYM_GONE`, a private symbol, with no flags and the value undefined,
  and when more than half are such gaps, `close_gaps` moves the others together. What goes through all properties passes over private symbols, or has to look for this one.
- **Calls** between functions of one realm stay in `exec` (`enter_closure`), as do `call`, `apply` and bound
  functions. Parameters that are plain locals stay where the caller pushed them (`FuncProto.args_in_place`).
- **Captured variables** live in an environment, all others in registers. `names.blood` finds out which are captured: a name counts only for
  the functions around one that does not bind it itself, or minified code, which has the same few names everywhere, would have
  environments everywhere, and a new one in each round of a loop. The parser notes for each name in how many functions and classes the deepest variable
  of that name stands, and if one is assigned to (`StrPool.marks`): most functions then need no look at their insides (`know_depths`, `is_once`).
  There is one table of that for the whole program: a list for each function would cost functions times names, which bundles have thousands of.
- **Parsing** is a large part of every program that loads much, so a token costs a few comparisons: names, spaces and comments are read in one go, and keywords are the first
  names of the pool, so that they are told by number. A node takes 24 bytes (`ast.blood`).
- **Iteration** of built-in iterators takes values without result objects (`iter_step`). Where only the library's iterators can be met, there is no iterator
  either (`raw_iter.blood`): the two operands that `for…of` and patterns keep are a position and the array, typed array, set, map or string itself. Sets and maps
  count who goes through them (`coll_hold`), and close the gaps of deleted entries only when nobody does. Machine code does strings with characters
  of two units too, as soon as it has met one (`jit_pair_step`).
  `[a, b] = [b, a]` as a statement and `const [a, b] = [x, y]` make no array either (`compile_taken_apart`): the values stay on the stack. `TakeApart` asks whether anybody could tell, and the code that
  does it by the book follows for programs that have changed how arrays are gone through.
- **Keys**: the first `Object.keys` or `for…in` of a shape makes a list of its names (`key_lists.blood`). `Object.keys` copies it; loops share one. A loop has three values on the stack, the object, that list and its place in it, so that nothing is made for it, and a generator keeps them as any others. Machine
  code finds it by the shape, so a loop may meet objects of any number of shapes. A list is good for an epoch, as nothing enumerable may come to the prototypes; objects with other names than
  those of their shape (proxies, typed arrays) get a list of their own each time.
  Instances of old classes (`Old.prototype.method = function…`) and what `Object.create` makes have enumerable names above them. After eight loops over objects of one prototype, with nothing changed on the
  way up (`names_settled`), such a list has these names too, and the epoch stands beside the shape in it. From then on the prototypes tell of each change, which outdates machine code. So one that changed after its
  names were kept has to stay the same for twice as many loops the next time: scopes and records are prototypes too. Not for arrays, functions and errors, nor with more than ordinary objects above. Indexes are in the lists as numbers, sorted, before all names, and an
  array without other properties needs no list at all but what it has now; the texts of small numbers are remembered (`Vm.index_text`).
- **Heads in JSON**: `JSON.stringify` keeps what comes before the values of objects of one shape (`,"key":` for each, `JsonHeads` in `b_json.blood`), from call to call. Only for shapes that objects share, as these do not change. Whatever gives
  numbers of shapes or names anew has to call `json_forget`: `trim_shapes` and `tidy_end` do.
- **Late scopes** (`late.blood`). Of all scopes that graphql, tsc and prettier made, 40, 68 and 81 % never had a function: it stood on a path that was not taken, an error or a
  promise. So a captured variable that nobody writes to once a function has it is a register like others, and where a function is made that uses such variables, that gets a scope of its own
  with their values (`compile_closure`). To it they are constants. `find_late` decides before a function is compiled, by the order of its text; loops, classes, `eval`, `with`,
  `arguments` and the first value count as well, and what it cannot tell stays in an environment. A block gives up its scope only if that makes no more of them on the usual path, and fewer on another:
  a function that is made each time needs its scope each time. The parser marks those that stand on a condition or behind an early end (`FuncNode.seldom`), and where there is none nothing is searched: without that mark
  1,000 functions of jest were, 93 of them for something, and it took 1.4 % longer. A function with a seldom closure in it takes 0.7 to 4.3 ns instead of 11 to 23. `tools/scopefuzz.mjs --closures` compares such functions with Node.
- **Rounds of a loop** have a scope each when a closure may capture it, but the next round gets a new one only if a closure was made in the last
  (`keep_env`; a scope that is kept has `extensible` false).
- **Strings**: joins from 512 units on refer to their halves, parts from 512 units on to the whole, and `s += t` costs the length of a short `t`
  from 64 units on, once `s` is itself the result of three joins (see "Strings"). Machine code remembers the joins of up to 32 units and the digits of integers until
  the next collection (`Vm.forget_joins`), and a string that was used as a key its name: so `o['k' + i]` finds the same string and the same name again. `vm.chars(s)` in Blood and `text_units` in machine code put a link together, so ask for the units only when they are needed: the length,
  or whether there are any, is in `JsStr.len`. Make parts with `vm.part`, not by copying from `vm.chars`.
- **What a new string costs** is memory that is not in the cache: 4 to 5 ns for each 64 bytes that it takes, its entry of 40 bytes included, as the heap goes through all its memory between two
  collections. So a string that is not made at all saves the most. Collections that come sooner cost more than the cache gives back.
- **Arrays with names of their own** (`list.count = 3`) read and take elements like others. Only what is kept as a property, as the elements of a sealed array are, has to be looked for:
  `KeyTable.numbers` says whether there may be any, and every way to add a key must keep it.
- **Frozen arrays** keep their elements in the list and are read like others. `Vm.list_frozen` says that the elements of a list are frozen: the array takes no new keys *and* its length is
  fixed. An array may get into that state without being frozen (`Object.preventExtensions`, and `length` made read-only by itself); then its elements become properties, so whoever changes one of the
  two goes through `Vm.shut` or `set_array_len_writable`. **What writes into a list asks `len_writable` first**, in machine code too (`CA_WRITES`), and what only reads need not ask.
- **Start-up**: functions of the library and of programs are compiled at their first call (`defer.blood`), since most never run. A program still
  hears of all its syntax errors at once: the parser finds nearly all, and notes the places of what the compiler may refuse (`Ast.risks`); functions around
  such a place do not wait. **A new early error in the compiler needs such a note**, and an error text must not depend on when it is found. Short functions,
  those called where they stand, and everything under a debugger or coverage do not wait either. `BODE_DEFER=always` lets every function
  wait, `never` none; the suites have to pass with both.
  The syntax tree of a program is let go at its second garbage collection (`Vm.let_go_trees`): a function that waits keeps its parameters and the place of its body, which is
  parsed again at the first call (`Ast.parse_later`), as Node does it too. Trees were 30 to 50 MB of a large program, and most of it is never called; what is called while the program loads
  still finds its tree. The compiler of a script in which nothing was parsed since the last collection also gives up what finds names in it (`Compiler.rest`), and makes it anew when it is needed
  (`StrPool.find_again`). What the
  body needs from around it has to be in `FuncNode` (`note_body`). A function whose parameters hold functions or classes does not wait, and neither
  does one that takes names for traces from around it. Programs in TypeScript, whose text changes after parsing, keep their trees; `BODE_DEFER=keep` does it for all.
  The bodies of most library functions are not even parsed before that: `tools/gen_lib.mjs` notes where they are (`lib_bodies`), as far as Node's
  parser agrees that they are whole. That works for functions in unindented lines and methods of classes and objects that start in one. With
  `BODE_DEV_LIB` all is parsed. An error in a library function therefore only shows when it is called.
  Tried, and not worth it: keeping the trees until functions are no longer compiled from them (to parse functions again costs 15 to 50 ms in large programs, the trees 5 % more memory
  and as much time); a parser that only skips functions (V8's reads 100 to 180 MB/s, at most 1.6 times as much as ours, which builds the whole tree); looking up the names of a
  file sixteen at a time, so that the processor fetches them together (0.1 %).
- **Loading files** costs more in the loader's own JavaScript than in the system: `node_paths.blood` normalizes paths and turns them into file URLs, and what is there is asked once while
  the outermost `require` runs (`known` in `cjs/loader.js`), as in Node. All system calls of loading jsdom's 1100 files take 2 % of its time.
  Tried, and dropped: a thread that finds and parses files before the program comes to them (the parser notes what a text asks for, the thread takes that in the order of loading and stays 2 MB of
  source ahead). Programs of many files started 5 to 15 % sooner by the clock, but took 9 to 20 % more processor time (jsdom, css and misc of tests/packages) and up to 16 % more memory. On two
  halves of one core it was 37 % more processor time and nothing gained. Finding the files a second time is only a part of that; the rest is the work of two threads on one memory. With 512 KB
  ahead memory grew by 2 to 5 %, but css gained nothing any more.
- **Natives for the library**: `node_fast.blood` reads and writes numbers and short strings in buffers, makes and
  slices them, takes chunks from descriptors, and sends text without a Buffer for it (`writeText`, and `writeParts` for several texts and
  Buffers in one system call). Each does the usual case and otherwise says that it did not: the
  library then falls back to its JavaScript, which also makes the errors.
- **Prototypes that change**: Express gives each request and response the prototype of its program. `change_proto` remembers which
  shape an object got the last time that one of its old shape got this prototype (`Shapes.moves`), from the second time on.
- **JSON**: `parse` remembers the last objects as models, and compares the next names in the text with those of the model
  instead of looking them up. `stringify` first tries `json_plain`, which writes what needs no function of the
  program (no accessor, `toJSON` or proxy) in one go and takes it back when it meets something else.
- **Fields of classes** that are constants, `[]` or `{}` have no function (`plain_field`). When all fields of a class are,
  the first instance leaves its shapes before and after in the record of the class, and later ones get all fields at once (`add_fields`).
- **Methods and accessors of classes** with plain names are made in one go (`ClassRun`, `class_run`): the prototype gets a shape of its own with room for all of them, getter and setter of one
  name are a pair from the start, and no code of the program can run in between. Computed names, static elements and private methods are done one after the other. The shape is not shared, as
  most classes are made once; one that is made again by the same code over the same prototype (in a factory) shares its shapes from the second time on (`Shapes.class_again`).
  Accessors get their names (`get x`) from the parser. `defineProperty` that only changes whether a property is listed or can be deleted changes these flags and nothing else (`define_flags`).
- **`structuredClone`** of plain data, errors, regular expressions, boxed values and buffers with their views copies the objects directly (`node_clone.blood`), when nobody could tell.
- **URLs** in the form in which they would be written anyway (`asWritten` in `internal/url.js`) are only taken apart when one of their parts is read. Their paths are made by `node_url.blood` in one walk, as texts of strangers may have a hundred thousand of `../`.
- **Copies**: assigning a `Vec`, or a struct with one, copies its contents. Taking a big value out of the VM
  needs `std.mem.replace` with a cheap stand-in and `move` on the way back; matching it out of an `Option`
  copies it.
- **Searches in text.** `indexOf` and its like read their strings in place, and look for the first unit 16 at a time
  (`scan_unit`). A regular expression knows which ASCII units a match can start with (`RxProg.first`, `RxProg.starts`) and
  is only tried there. A native that runs no code of the program takes `vm.chars`, not a copy.

## Exceptions

A JS `throw` is the Blood failure `Throw {}`, with the thrown value in `vm.exc`. Every
function that can run JS has the signature `needs { Io } fails { Throw }`. Create errors with
`fail vm.throw_type("msg")`, `throw_range`, `throw_syntax` or `throw_reference`.

`error.stack` costs little until it is read: the constructor only stores the raw frames (`raw_trace`). The first
read makes the text, its first line included, so a name or message set in between shows, as in V8. The runtime's
own errors carry the symbol `kIsNodeError`, which puts their code after the name in that line. An error made with
`withoutStack` (`internal/errors.js`) has no frames; its stack is the first line alone, or is captured later.
What Node throws natively (`process.dlopen`, `vm` timeouts, `cpSync`, `v8.deserialize`, a fatal `TextDecoder`) has its code as a property only: make such errors plainly, with
`Object.assign(new Error(text), { code })`, in the order in which Node sets the keys. Errors from the C++ library in Node, as those of `cpSync` for a whole
folder, are `nativeError` in `lib/fs.js`. Syntax errors of ES modules have no place in front of their stack; `places` in `internal/errors.js` keeps it for the case that nobody catches them.

### The end of the stack

No input may crash the process, however deeply it nests: it ends in a `RangeError` that can be caught
(`src/stack.blood`). The limit is an address, not a count, since a level of the parser and one of `JSON.stringify`
take very different amounts:

- At the start, `Vm.limit_stack` raises the soft limit of the process and sets `vm.stack_floor`. Whatever recurses on
  the native stack asks for `needs { Stack }` (part of `Io`) and calls `vm.stack_check()?` first. The parser, the
  compiler and patterns of regular expressions have no `vm`: they get the floor as a number and fail with `TOO_DEEP`,
  which `throw_syntax` turns into a `RangeError`.
- Calls between JavaScript functions take no native stack; `vm.max_frames` limits them. `--stack-size` moves both
  limits, and each worker has its own. With a limit on address space the default stack takes a small part of that.
- A built-in function that calls JavaScript takes 3 to 10 KB of the native stack a level, in V8 1.3. Such calls end at `vm.call_floor`, where 32 MB are in
  use (`Vm.call_check` in `invoke`): deeper than in Node by any way, but a program that calls itself without end through `push`, a getter or `toString` is not
  twenty times as deep. The parser and what goes through nested values have the whole stack.
- V8 has the arguments of a call on its stack, so that `f(...list)`, `apply` and their like fail with more than 125,952 (`Vm.args_check`; it goes by `--stack-size`, too). bode
  has room for more but does the same: programs count on the error, and `lib/` must not spread lists of any length either.
- Where V8 has no limit, there is a loop with a list of its own instead: sums and `&&` of any length (`1+1+…`),
  `JSON.parse`, `JSON.stringify`, bound functions and proxies in a row, module graphs.
- The look at the stack is in every step of the parser, so it has to be two instructions: see `Stack.at` for how the address is had without a call.
- The SQL engine has errors of its own for this. `Conn.room` says for how many levels of nesting there is stack, at most 8 KB each; the parser counts
  against it (`Parser.nested`), and so does what makes one expression of views over views (`Gen.shallow`). A statement is not compiled with little stack left.
- `node tools/recursion.mjs` lists functions in `src/` that may call each other without a look at the stack. Run it
  after adding one that recurses; `tests/smoke/deep.js` and `deep_sql.js` try the depths.

## Interpreter

- Stack VM. Calling convention: `[callee, this, arg0..argN]` on `vm.stack`. Frame locals sit
  above the args. JS-to-JS calls push a `Frame` and do not recurse natively. Natives and
  `vm.call()` re-enter `run()`. How deep both may go: see "The end of the stack".
- Try/catch uses a handler stack (`TryStart`/`TryEnd`). `run()` catches `Throw` from `exec`,
  unwinds to the nearest handler and resumes.
- `finally` compiles to completion records `[value, kind]` with per-site dispatch.
- **Scopes:** a binding is *captured* if its name appears inside any nested function. Captured
  bindings live in heap `Kind.Env` objects addressed by (hops, slot). All others live in frame
  registers. Top-level `var`/`function` declarations become properties of the global object.
  Top-level `let`/`const` go in `vm.global_lex`.
- Arrows capture `this`/`new_target` in the closure when created.
- **Direct eval:** a function containing a direct eval (its own or nested) keeps every binding in
  an Env. Each call site records a snapshot of the compile-time scope chain (`EvalSite`); the
  eval code is compiled against it and runs as an arrow-like closure over the caller's env.
- **Dynamic scopes** (`Scope.dyn`): `with` objects and the `var`s added by sloppy eval are 2-slot
  Envs `[object, is_with]`. A name reference that crosses one compiles to `DynProbe` per scope,
  then `DynGet`/`DynSet`/`DynCallee`/`DynDelete`, then the static access as the fallback.
- **Completion values** (scripts and eval only) are kept in the register `FnState.cv`.
- **Global declarations:** `GlobalCheck` runs all conflict checks before `GlobalVars` creates
  anything.
- **Mapped arguments** (`Kind.MappedArgs`) alias the parameters' Env slots. `mapped_sync` refreshes
  a property before it is read; defining or deleting it updates or drops the alias.
- **Handler height:** an exception handler truncates the operand stack to its height at `TryStart`.
  Use `TryStartBelow` when the value on top is consumed inside the protected code.

## Built-ins

- **The library's globals:** Node's own code does not notice when a program replaces `Promise`, `setTimeout` or `Map`. Once the library is loaded, `sys.keepGlobals()` lets the global names
  in its functions mean the values of that time (`Vm.keep_globals`).
- **The library's methods** (`kept.blood`): neither does it notice when a program replaces or removes a built-in method, such as `Map.prototype.get` or `Object.keys`. All of them are pinned at
  the same moment, as those are that machine code relies on; the first change of one puts what was there aside, and from then on the library's functions, and built-in functions that they
  call (`get_here`), ask for that name there first. Until a program does that, it costs nothing.
  It goes through its own lists, maps and sets with the iterators of the start, too (`library_iterates`), and never asks these for a `return`, which only a program can have given them. So `const [a, b] = list` is
  as good in `lib/` as `const { 0: a, 1: b } = list` (`tests/smoke/library_lists.js`). What a program *adds* to `Object.prototype` does reach the library: tables that are
  asked with a program's keys, and objects of options, therefore have `__proto__: null`. Classes that are written in JavaScript are not protected, as programs patch those of Node, too.
  Functions that modules export are taken when the library is loaded (`const { setTimeout } = require('timers')`), except where programs count on Node looking them up each time, as `exec()` does with
  `child_process.execFile`; the smoke test `replaced_functions` has these.
- **Texts of dates** (`date_text.blood`): `Date.parse` tries the format of the standard first, and then reads everything else after the rules of V8's old parser.

A native function is `Kind.Native { id }`. Ids are grouped in ranges of 100 (`N_OBJECT=100`,
`N_ARRAY=300`, …, see builtins.blood). `call_native` routes each range to that module's
`native_*` function, which matches on the id. To add a module:

1. Claim an `N_*` range and add a branch to `call_native`.
2. Write `install_x(mut vm)` using `def_ctor`, `def_method`, `def_getter`, `def_value` and
   `def_sym_method`, then call it from `init_realm`.
3. Write `native_x(mut vm, id, f, this, base, argc, nt) -> Value needs { Io } fails { Throw }`.
   Read arguments with `vm.arg(base, argc, i)`. `nt` is new.target (Undef for a plain call).

Spec helpers worth reusing: `get`/`set_with`/`define_own`/`delete_prop`/`has_property`,
`create_data_prop_or_throw`, `length_of`, `get_index`/`set_index`, `get_method`, `call`/`construct`,
`get_iterator`/`iter_step`/`iter_close`, `iter_result`, `get_prototype_from_ctor`,
`array_species_create`, `to_*` conversions.

**Small maps and sets** keep their memory when they die, up to 8 entries, for the next ones (`MapHeap.warm`): most live for one function. A collection lets go of what was not used (`cool_maps`).
`new Map(list)` and `new Set(list)` of an array are filled in machine code (`jit_new_filled`), but only in memory that is there already: what the interpreter fills gives memory to the next 16 as well
(`warm_maps`), and a place without any is not taken, or half of them would stay without for ever. What goes wrong in the middle, as a pair that is none, begins anew in the interpreter: nobody has seen the first map.
For those that are filled one by one this does not pay: it only saves time until the first ones have died, and costs some after that. `WeakMap` and `WeakSet` without a list are made there too
(`jit_new_coll`); as they have the kind of a map, whatever asks for a map by its kind must also ask whether it is weak (`need_coll`).
**The first shape** of an object is given to it when it is made, if its prototype is among the last ones that got objects (`recent_root`), so that machine code
knows objects that natives made without a look at them first.

### Math

`b_math.blood` has the functions that are no single instruction. Their results are those of V8 to the last bit, so they follow fdlibm operation by operation, and none may be
put in another order, however equal it looks: that changes the last digit of some results. There is one of each, for the interpreter,
for callbacks and for machine code, which calls them itself (`jit_math.blood`), and nothing of Math is calculated while compiling. SQL's functions of the same names are those of the C library, as in Node.

`x ** y` and `Math.pow` are both `js_pow`: Node takes these from the C library, and so do we, except for squares and roots, which are one instruction. Constants are put together
by `exact_pow` while compiling only if they are integers and the result is exact, so that it does not matter which library the machine has.

`node tools/mathfuzz.mjs` compares all of it with Node, also `String`, `toFixed`, `toString(radix)` and the like.

## GC

Marking runs only at safepoints (calls, backward jumps, closure creation) once
`vm.allocs >= vm.gc_threshold`. Roots: the stack, frames, handlers, `vm.intr`, the global,
global lexicals, jobs, templates, generator saves, `vm.handles`, and what a native has in its
local variables: numbers on the native stack and in the registers that are those of living
objects, strings or BigInts keep them (`stack_numbers` goes over the stack once and notes each number in a bitmap, from which
`pin_objects` and `pin_stack` take theirs). Symbols are numbered from `SYM_BASE` on, as small numbers are
all over that stack and would keep some of them for no reason. Deep recursion makes that stack tens of megabytes long, so its size counts for when the next
collection comes, like the living objects do. **What is in a `Vec` is not found: a native that holds a list
of fresh values across a call into JS must push them onto `vm.handles`.** When the program itself asks for a collection (`gc()`), it may
want to see something die that was in use just now, and is still on the stack. Then only the frames of built-in functions that wait for a callback are
looked at: `NativeCall.from` says where such a function begins on the stack, and `run_in` notes where JavaScript begins to run for it, in the interpreter or in
machine code. So **operators, which are no built-in functions, must keep what they hold on `vm.handles` or `vm.stack`**: what an assignment brings to a
proxy, or the prototypes that `for…in` goes through. `tools/holdtest.mjs` calls all built-in functions
with arguments that nothing else holds, and collects in each callback.
`tests/smoke/convert.js` with `BODE_GC=100` finds who forgot. `invoke` truncates the
handles after the native returns. A native that makes much without calling JavaScript, as `join` does with nested lists, has to ask itself (`vm.maybe_gc()`).

A collection that the program did not ask for looks at the whole stack, but for objects it leaves out the frames that rest (`frames_at_rest`): those of the outermost run
of the interpreter, and of the runs that the event loop's runner of jobs begins (`Vm.rests`). All that the interpreter works with lies on `vm.stack` where a collection begins and where an
instruction calls a function, while its frames are large and keep values of instructions that are long over, for as long as the function runs. One such value held the syntax trees
of prettier, and its peak was 190 MB or 270, by chance. Further in nothing rests: a built-in function or an operator that waits there may have an object in a register, and that
lies in whichever frame below was the first to need the register. So `forEach`, `sort` and accessors see to what they leave only when they return. `tests/smoke/stale_values.js` looks at it.

### The dead

A collection only marks, in a table of bits beside the objects (`vm.heap.marks`) and one of bytes beside the strings (`text_marks`), and touches nothing that is dead (`heap.blood`), nor the strings that live.

- **New objects go through the gaps.** Places are taken in groups of 64, which are one word of marks. When a group is used up, the dead of the next one give back the memory they own, and the word
  with the places that are then free is all that the next allocations look at, in Blood (`take_place`) as in machine code (`jit_shared_alloc`, `next_group`).
- **The rest is freed in slices** at the stops, every 4,000 allocations: objects that allocation will not get to before the next collection, from the end of the table down (`heap_stop`), and strings (`sweep_texts`).
  No new string gets a place that is not swept yet. So a stop sweeps on until there are places for as many as were made between the last two (`find_texts`), and a string that finds none nevertheless
  sweeps a small row itself (`text_places`): where many strings live, few places are found, and new ones at the end of the table would make it longer with every collection. Places are looked for at the end of the table, among
  65,536 strings at most, about 0.1 ms, after which the table grows a little instead. The even share of each stop is taken from the front, where a program has what it keeps from its beginning on. No more than needed is swept:
  what is freed long before its memory is used again is no longer in the cache then. A buffer that strings share is only cut after the last slice, and only if nothing was appended to it meanwhile. Links and parts have marked what they need before (`mark_links`).
  Only a collection that somebody asked for (`gc()`) frees all at once, and those of programs with WebAssembly or with few but large strings, lists and buffers, which would take up to half as much memory again otherwise.
- **Places of strings that nobody needs rest** (`text_rests`). The list of free places is made anew by each collection, so a table that was long once cost every later collection a look at all of its places: 0.8 ms for 300,000, and
  20 of 490 µs for each page of a server that had made 600,000 strings at its start. What is left over, beyond as many as were taken since the collection before, was not needed for two rounds: so many places may rest in the next
  one, in rows of 256 in which no string is. No sweep looks at those. They are woken when a stop finds too few others, but only where no sweep is still to come: it would take a new string there for a dead one. What maps have, too, is
  counted only where the heap may be near its limit (`maps_most`).
- **So the dead still look alive for a while.** Whoever goes through all objects, or finds one by a number that it did not keep alive, must ask `vm.in_use(o)`. Finalizers and weak references see the marks and need not wait.
- **Before a program sleeps** (`give_back` in `node_bind.blood`) it collects once if blocks of 32 MB and more in all were made since the last time and are more than the rest of the heap (`Vm.large_waits`).
  The collection that such a block brings on finds it in use, mostly, and the next one is far away. It looks only at what the program can reach, as `gc()` does, since the stack still has numbers of what was in use.
- **A kind of object that owns more than its list** (a buffer, a map, a coroutine) goes into `owns_more`, `k_owners` in `jit_layout.blood` and `free_obj`. Those are freed at a stop, and their places
  are used only after the next collection.
- **Objects that caches know by number** are made `watched` with `vm.watch(o)`, never by the field: the place of one that has died is not used again until all groups of realms that watched it have a new epoch, so what caches and
  machine code know about its number stays harmless (`watched_dead`, `vm.heap.retired`). The epoch only advances for them when 8192 such places wait. Advancing it for each dead one made
  large programs compile the same functions again after every collection. A number of a retired object must never go to another one before that.
- **Who may still hold the number of a dead watched object, and how each is told** before its place is taken again:

  | Holder | Knows it by | Is told by |
  |---|---|---|
  | Pieces of machine code, of any context, and the functions that are parts of them | a number or a shape in the code, in facts of ways and exits | the epoch of its group, which the code compares (`Jc.need_epoch`); whoever translates watches with `watch`, `watch_for`, `watch_places` or `watch_names` |
  | The table of places (`vm.jit.places`), one for all contexts | shape of the receiver, number of the holder | the epoch in each entry, and `Vm.empty_caches` |
  | Inline caches (`vm.ics`), one for all contexts | the same | the epoch in each entry, and `Vm.empty_caches` |
  | What natives and the engine found out about a chain (`raw_kinds`, `chain_index_free`, `promise_as_made`, the words that machine code compares for them) | number of the first prototype | the epoch beside it |
  | Lists of names for `for…in` and for copies of objects (`key_lists.blood`) | shape, number of the first prototype | the epoch beside it; the quick ones are emptied before each collection |
  | Closures that machine code calls by number (`note_called`) | their number | nothing: their places wait until that code is gone (`buried`) |
  | Frames, also those that are not made yet, and generators | the object itself | nothing: it lives |

  The epoch throws away machine code, which is right for the first line only. So an object has in `known` whether anybody but the two tables in the middle has asked (`KNOWN_CODE`). If not, its place waits in
  `vm.heap.faint`, and when more than 8192 do, `Vm.empty_caches` empties both tables, and no code is lost. Libraries make an object from a new one each time (`Object.create(new Schema())`, as vnopts does for each option):
  when that counted like the rest, prettier's test suite threw away all its machine code every few seconds, and took 1.9 times the time of Node. **Not to say anything is safe:** every `watch…` counts as machine code, and only who
  writes to nothing but these two tables may use `watch_lightly` or `locate_lightly`. Whoever adds a third table has to empty it there. With `BODE_GC=dead,N` the places go back at every collection;
  `tests/smoke/dead_prototypes.js` takes them again at once.
- **What one realm changes is nothing to the others** (`epochs.blood`). `vm.epoch` is the number of the realm at work, and `switch_realm` exchanges it like the global object. Realms are in
  eight groups, the program's own alone in the first; no two groups ever have the same number, so whatever is noted with a number was noted by code of that group. `Obj.watched` has a bit for each
  group whose code asked, and a change of the object is a new number for those only. So who watches an object must do so while the realm of its code is at work, and who
  answers from something noted earlier must have found the present number there. Test runners make a context for each file, and these change built-ins of theirs all the time (`Function.prototype.toString`,
  polyfills): with one number for all, each of them outdated the machine code of the runner. `tests/smoke/contexts_change.js`, `worldfuzz --realms` and `jitfuzz --contexts` are about this.
- **What a context costs.** The built-ins of a context get shapes of their own from the fourth property on (`settle`), as steps in the table that all share would only pile up there; those that are written in
  JavaScript (`I_JS_BUILTINS`) are compiled once, and each other realm gets a closure of the same function. Whoever adds something to `init_realm` pays for it with each context: count with a tracer, not with a clock.
- **What is watched of a prototype:** `vm.watch(o)` tells of any change. Whoever only asked for one name uses `vm.watch_for(o, key, adds)`, as `locate_key` and `locate_to_add` do, and what looks for `Symbol.hasInstance`, a tag or a `then` that is not there: then a property whose name nobody
  asked for (`vm.heap.asked`, two bits for each name) comes and goes without a new epoch. Test runners put the current test on an object that is the prototype of others and take it away again; when each time outdated
  all machine code, their programs ran as if there were none. Code that only relies on where properties are that the object has, as a hot `Error.captureStackTrace(o)` does, uses `vm.watch_places(o)`: others may come, none may go.
  Code that only relies on which object it is, as `Object.create(p)` with a `p` known to be the same, uses `vm.watch_names(p, …)`: it may be given whatever nobody asked it for. Tables that others inherit from are filled by number after that, and protobufjs makes
  one for each enumeration: as long as its first `Object.create` watched all of the table, a program that loads .proto files lost all its machine code again and again. `tools/exittest.mjs` fails where a small function outdates all code more than ten times. Code that relies on more than the name it looked up (all names, the shape) needs `vm.watch`. A property that
  makes others move (the fourth of an array, see `append_beside`) is always a new epoch, as places are known.
- **The tables do not move** in most programs: they get room for a million objects and strings at the start, of which only what is used takes memory (`pages_begin`); with a limit on address space, for as many as a small share of it holds.
- **When the next collection comes** follows what lives: after twice as many allocations as there are objects left, 200,000 at least. If collections take more than a thirty-third of the time, and only then,
  there may be up to three times as many, but no more than the free places of both tables have room for: the program had that memory already (`longer_step`). What collections would
  take with the short step counts: when what they took after a long one did, long and short ones took turns in a server whose tables had grown once, and each short one freed all that only the long one had used. After 600,000
  objects at its start a server of small pages took 70 to 80 µs for each instead of 42 to 45.
- **One thread marks.** Helpers were counted before they were built: on GitHub's machines (two cores with two threads each) three processes that mark at once get through 2.3 times as much as one, four
  through 2.4 times. Marking is 5 % of the time of a large program of tsc and 7 % of prettier's, so that less than 3 % of tsc's was to be had, without what sharing the work costs.

### The limit of the heap

`--max-old-space-size`, `resourceLimits` of a worker, or half of the memory that is available (at most 4144 MiB; what the control
group allows counts, `lib/internal/memory_limits.js`, and there it is three quarters, since objects are larger than in V8) set `vm.heap_limit`. When what is left after a collection is over it, `vm.heap_full` is set
and the next look at `check_deadline` ends the program with V8's message and SIGABRT (`heap_exhausted`), or ends the worker with
`ERR_WORKER_OUT_OF_MEMORY`. A worker without limits of its own gets the same share as the main thread (`heapShare` in `options.js`): with more, a container would end the whole process. `--heapsnapshot-near-heap-limit` hooks in there.
If the system limits the memory of the process (`ulimit -d`, `-v`), garbage may take half of what is left of it, and no more room is asked for in the table of objects
(`Vm.pace_to_memory`).
If a container (a control group) limits it, the system ends a program that is over that without a word. So after each collection bode asks how much the process has (`Vm.own_bytes`), and makes the next one
due earlier if need be (`Vm.pace_to_group`): new objects may take the places of all that is dead, and garbage beyond that half of what is left up to 15/16 of the limit. Large TypeScript takes 480 MB
without a limit and runs in a container of 370. It did so before, too, when the limit of the heap was half of the container and nobody looked at the process, but with 11 % more CPU time (5 % with 400 MB, none from
450 on); and a program with 60 MB of living objects gave up in one of 130 MB, where Node runs in 115 (`tests/root/limited.js`).

- **What grows has to be counted.** Collections, and with them the limit, only come when `vm.allocs` grows. An object is one; lists of 20 elements
  and more (`BIG_LIST`), tables of Maps and Sets, long strings and buffers add to it by their size (`big_list_cost`, `count_growth`). A new
  kind of storage that a program can make large without making objects must do the same, or the machine runs out of memory first.
- There is no way to recover when `malloc` itself fails: that is a trap in Blood's library.
- `Vm.collect` (`node_memory.blood`) notes time, sizes and cause of each collection while somebody listens; `lib/internal/gc_events.js` turns the
  notes into performance entries, `v8.GCProfiler` and trace events.

### At rest

A server that has done its work, or a program that waits for a second, holds the garbage since the last collection, and the places of all the garbage before: nothing asks for a collection when nothing is
allocated. So when the event loop has slept for a second (and 20 times as long as the last collection took, so that this is no more than a twentieth of the work), or when hardly any time was spent in ten seconds, there is one more collection (`Vm.may_rest`, `Vm.rest` in `heap.blood`), if enough was allocated since
the last rest. It frees all that is dead at once instead of when its place is taken, drops the lists of blocks that machine code keeps, gives pages of the object table on which nothing lives back to the
system (`release_pages`; never those of the library's image, which other threads share), and then what `malloc` has free. A small server that had 35 MB of its own has 14 after that, for 9 ms once; those of
`tools/bench/memory.mjs` have a fifth to a third less.

With a million living objects marking takes 15 ms or more, and a request that comes then must not wait for that. So all of it goes in steps of about a third of a millisecond, between which `Vm.asked`
looks whether one of the things that the program sleeps for has come. If so while objects are marked, that is given up: the marks of the last collection come back (`Vm.give_up`), nothing was freed, and the next
long sleep begins anew. Afterwards the rest can stop anywhere and goes on in the next sleep (`Heap.unfreed`). What comes between marking and freeing (weak references, the tables of names) is one step.
`BODE_GC=rest` rests at every sleep and pretends at arbitrary steps that somebody came, whereupon the loop turns once and the next rest goes to its end; `tools/bench/pauses.mjs` measures how long requests wait.

### Large pages

A program with a large heap spends much of its time on pages: the system makes each of 4 KB when it is first used, and the processor looks them up. `pages.blood` asks Linux
for pages of 2 MB (`madvise`) once the heap has grown by 32 MB, which halves the time in the kernel for some percent more memory. It has to ask before memory is used,
so every 4,000 allocations there is a short stop (`stop_only`), 0.15 ms at most in Express, and one before a large source text is parsed. `vm.gc_threshold` is therefore where to stop next, and `vm.pages.due` is when
the next collection is due: set both, with `Vm.pace`. Machine code is in large pages after its first 2 MB.
A thread that has the next pages of the tables and the heap ready (`MADV_POPULATE_WRITE`) was tried: with large pages it saved nothing (-0.1 % of the time) and took 6 % more memory.
The table of objects grows by moving its pages (`grow_table`), which the system only does for one mapping: so whatever is mapped or asked for on a part of it has to be made the same
everywhere (`own_pages`), or 100 MB are copied, twice. `BODE_GC=log` says which of both happened.

### Code and names

Most collections free objects and strings only. When much has been compiled (8 MB, or half of what there is) or many names and symbols are new (20,000,
or half), the next one is *tidy* (`tidy.blood`): it also frees compiled code with all that belongs to it (functions, inline caches, side tables,
positions, source), atoms, symbols, programs of RegExps and records of modules. Which code the living objects are of is found in a pass over
the marked ones (`tidy_look_at_marked`), so that machine code marks as always; looking through all code for names still makes such a collection longer than others. A program that loads much has all in use
that is new, so after one that freed less than an eighth twice as much has to be new, and twice as much again, until one was worth it (`tidy.patience`).

- Code goes by whole scripts. A script lives while there is a closure, frame, suspended generator, unread stack trace, `vm.Script` or module of it, or a
  living script that it compiled. While a debugger, profile or coverage is on, code stays, because they know it by number.
- Nothing moves. Free places are used again (`tidy.spare`), so **numbers of scripts, functions, atoms, symbols, inline caches and programs come back with
  another meaning.** A table that has such numbers must keep what they stand for alive, or forget the dead ones in the sweep.
  Machine code that contains the number of another function notes it in `vm.jit.known`; when one of those dies, all machine code is dropped.
- Add scripts and symbols with `add_script` and `add_sym`, never with `push`, or places are not used again.
- Blood code may keep an atom, symbol or function in a local variable while it runs JavaScript: a tidy collection takes everything on the native stack
  for such numbers. **What is in a `Vec` is not seen.** Lists from `own_property_keys` are put on `vm.handles` for that reason; other lists that live
  across a call into JavaScript have to go there too.

What a `WeakRef` was made for or gave out stays until the microtasks have run (`vm.kept`), as in V8. Symbols from `Symbol.for` go as well, but not while
an addon refers to one, even weakly: it could see that.

`BODE_GC=always` makes every collection tidy, `mixed` every second one, `shapes` lets go of unused shapes in each, and a number (`BODE_GC=always,2000`) is how many allocations there are between two. What is freed too early
then shows soon: run the test suites with it after changes here. With `dead` the dead are overwritten with references to nobody, so that whoever still uses one fails at once.
`log` tells how long each part of a collection took, and the stops before it. `rest` is about sleeping programs ("At rest"), and goes with the others: `BODE_GC=rest,dead`.

## Generators, async functions and promises

`generator.blood` and `b_promise.blood`. A generator, async function or async generator body runs
in an ordinary frame whose `gen` field names its coroutine object (`Kind.Generator`). Suspending
(`GenStart`, `Yield`, `YieldRaw`, `Await`) detaches the frame, its operand-stack segment and its
handler entries into that object (indices relative to the segment) and makes `exec` return
`Empty`. `gen_resume` pushes them back above the current stack as an entry frame, pushes
`[received mode]` (0 next/fulfilled, 1 throw/rejected, 2 return) and runs a nested loop;
`ResumeMode` dispatches on the mode, and the compiled return path runs `finally` blocks via
`emit_exit` after `TrimStack` drops untracked expression temporaries.

An async function begins as an ordinary frame, on the stack and in the machine code of its caller, and has neither a coroutine object nor a
promise at first. Most return without waiting: `ReturnAsync`, which the compiler writes for `Return` there, then hands out a promise that is
settled already (`return_promise`), and a throw out of the body ends in `unwind` with a rejected one (`throw_promise`). The first
`Await` makes the coroutine object and the promise, moves the frame into it and returns the promise to the caller (`await_first`); from then on it
is resumed like any other. What must be seen from the outside is the same, except for promise hooks and debuggers, which want to hear of the
promise before the body runs: while there are any (`starts_apart`, for machine code the word `WORDS_HOOKED`) `start_async_fn` makes all of it first.

`coroutine_continue` handles each outcome (await → `wait_for`: one reaction
record whose handler is the coroutine itself, or native closures holding it while promise hooks are on; async generator
yields settle the request queue).
The reactions of a pending promise are four values each in its `elems`: the two handlers (the first is the coroutine
for `await`), what to settle, and the async context. What to settle is the promise itself; only for a promise of a subclass, or while hooks
are on, an array of promise, resolving functions and the promise that hooks see (`reaction_target`). Resolving functions are not
made when nobody can get hold of them. `Promise.all`, `allSettled`, `any` and `race` make no functions for their elements either: the handler of each
reaction is one record that they share (`combine`), and what would be settled is the index of the element. A thenable that is no ordinary promise
gets real functions. The job queue (`vm.jobs`) is drained FIFO by `run_jobs` after the script. The engine reads the current async context
from a cell shared with `internal/async_context.js` (`asyncCell`), without a call. The GC traces suspended frames through `mark_kind`.

### `await` that does not wait

Most awaits meet something that is settled already. The function would be suspended, queued and resumed only to find its own frame again. When
nothing else could run in between, nobody can tell whether that happened, so the frame stays where it is and goes on at once:

- `WORDS_WOKEN` holds the place of the frame for which that is so. It is set when the last job of the queue wakes a coroutine and no hooks or debugger
  listen (`note_woken`), and set to 0 by the first job that is queued (`waits_again`). `may_pass` compares it with the frame that awaits. What is
  awaited has to be a settled promise as the engine made it, or a value without `then` (`has_no_then`).
- After such a pass (`WORDS_PASSED`) the function has *not* returned to its caller, although the caller may believe it did. Who needs to know asks
  for it: the async context (`context_changes`) and stack traces (`steps_async`).
- `await f()` hands the frame of `f` the state of the caller (`hand_on`). When `f` returns, `ReturnAsync` gives the raw value and no promise is made.
  `WORDS_HANDS` is where the last call like that was made; machine code sets it.
- `for await` over an async generator or a plain list steps it in the same way (`AsyncIterNext`, `async_step`): the value goes from `yield` to the loop
  without a request, promise or result object. If the generator does wait, its request is made then.

- `new Promise(f)` with a plain function is done by a stand-in (`stand_in.blood`): `f` runs in the machine code of the caller, and `PromisePart` makes
  the promise and settles it. Stand-ins are not shown in traces, "new Promise" is.
- The library's own promises (`sys.newPromise`, `sys.settlePromise`, `sys.soon`; `Deferred` in `internal/webstreams/util.js`) have no resolving functions, and
  machine code makes and fulfils them (`jit_promises` in `jit_gen.blood`). Where one coroutine or function waits, the job goes from there straight into
  `vm.jobs`. A value that is an object has to be known to have no `then`.
- The queue of jobs runs in machine code (`jit_jobs.blood`): `then` with a function, `finally`, resolving functions, thenables, and async functions that go on. It leaves for one job at a time when that needs
  the interpreter. `WORDS_THENLESS` has shapes of which it is known that they have no `then`, and `WORDS_BARE` prototypes of the main realm for objects without properties: arrays mostly have no shape
  (`jit_note_thenless`). Jobs that were queued meanwhile take the places of those that are done, if there are no more of them than before, so that a chain does not go through `drain_jobs` for
  each link; `jit_job_now` tells the old job at a place from the new one. All of this holds as long as nobody changed promises (`WORDS_MADE`), and stops while there are promise hooks or a debugger.
- An async function that is over gives up its coroutine at once (`gen_over`), so the next call finds the place still in the cache.
- `queueMicrotask` (`internal/process/task_queues.js`) hangs a task on the one queued before if no other job came between; both run in one job.
- `Promise.all` and its like step lists without result objects (`Vm.combine`), and a plain value among them needs no promise. The record of what is still to come has its memory from the free blocks: it lives for a moment, and to give it back cost a fifth of a `Promise.all`. A plain list of promises as the engine makes them is gone
  through at once (`combine_quick`), and machine code counts the outcomes and settles the whole.
- The state of a DisposableStack is held by classes that all realms share (`I_STACK_HOLDERS`, made in the first), so that the methods of one context work with the stacks of another, as with all
  other objects that have an inner state.
- A context made with `microtaskMode: 'afterEvaluate'` has a queue of its own (`Realm.own_jobs`), drained after each of its scripts. A job goes where its function belongs to, bound functions
  and proxies followed to the end (`realm_behind`); without a function for the outcome to that of the other handler, else to the realm at work, which is therefore set before each job (`drain_jobs`).
  `WORDS_APART` says that there is such a realm; without one nothing of this is asked. `tests/smoke/contexts_own_jobs.js` compares with Node.
- Jobs that run one after another in machine code never come by the places where the interpreter collects: `drain_jobs` asks between two of them (`maybe_gc`).

Whatever makes something runnable has to queue a job or call `waits_again` before JavaScript gets control again. Changes here need `tools/jitfuzz.mjs --only 8,9,10`, which compares the order of events in async functions, async
generators and generators with Node.

### Lists of the library

A program may put a setter or a read-only value on `Array.prototype[0]`. In functions of `lib/`, `a[a.length] = x` and `a[i] = x` for a missing element
therefore add the element to the list itself and ask no prototype (`Vm.adds_elems`), as Node's do with `ArrayPrototypePush` and friends.
`slice`, `map` and their like give plain arrays there, whatever `Array.prototype.constructor` is by now (`Vm.in_library`).

### Texts of errors

"x.y is not a function" needs the source of the expression. `messages.blood` parses the function at work for it, or the whole file where that does
not do, and notes the text by script and position in a small table (`SiteText`), so a place that fails again and again is parsed once.

An error of syntax is the one that V8 finds first, which is not always the first that this parser meets. Private names are resolved when the outermost class
ends, so the error of a name that nobody declares is weighed against the one that ended the class: the earlier place wins. Texts of a program that are only a part of
what is parsed, as for `Function(...)`, `vm.compileFunction()` and CommonJS files, come with a `Wrap`, which says where the program's own part is: nothing in
there can end the parameters or the body early, and errors name no place outside of it. `tools/syntaxfuzz.mjs` and `tools/semfuzz.mjs` compare with Node.

**The first error.** A text with several errors is refused for the one that stands first in it, as in V8. The parser finds most of them in order, but names that are declared twice only at the end of
a block or function, where it is cheap. So `Parser.first_error` reads a refused text once more and notes each declaration as it comes (`parse_order.blood`): that finds `let a; let a` before what is
wrong behind it, and after an error it still looks at the blocks and functions that are open. A sound text costs nothing of this.

**Mistakes of V8 that bode does not make.** `tools/semfuzz.mjs` leaves them out (`STAYS`), each with its test of test262 or its place in the standard:

- `yield*` and `for await` in async functions over an iterator that is not async, `Iterator.concat` and `Object.fromEntries`: V8 calls `return` of an iterator that failed itself, in `next`, `done` or `value`. By the standard that is over.
- `take` and `drop` of iterators refuse limits above `Number.MAX_SAFE_INTEGER`, which V8 does not yet.
- `f.apply(x, list)` and Reflect.apply read `length` of a typed array as of any other object. V8 takes as many elements as there are, whatever its `length` was made to say (`tests/smoke/typed_arguments_length.js`).
- A sealed array stays sealed when one of its elements is made read-only. V8 then takes the others for configurable, and lets them be deleted. `tools/jitfuzz.mjs` leaves that out.
- An assignment in a `with` finds its variable before the value is evaluated, and looks once more whether it is there when it assigns (`has` of a proxy). V8 looks once, after the value.
- What a class extends is looked at before the keys of its members are evaluated, not after.
- A variable that is used too early where its name passes a `with` or what a sloppy `eval` declared: V8 says that it "is not defined", bode "Cannot access 'x' before initialization", as everywhere else.
- `var b` in a sloppy `eval`, where `b` is a rest parameter or stands in a pattern among the parameters: that is the parameter, as with any other. V8 makes a new variable, which hides it.
- Texts for Temporal: V8 takes `6M76M` in a duration and an annotation such as `[u-]ca=x]` or one whose value ends with a hyphen, and refuses a key of one letter (`[u=gregory]`), all against the grammar of the
  standard. `tools/damagefuzz.mjs` shows these as differences.
- `f(yield* 3)`: V8 says that `f` cannot be iterated or, in an async generator, that it is not a function.
- `var arguments` or `function arguments() {}` in a sloppy `eval` among the parameters of a function: a SyntaxError, as `arguments` is there already (test262 has tests of it). V8 declares it once more.
- `var a = delete a` in a sloppy `eval`: the value goes where `a` was found before the right side ran, and makes the variable anew there. V8 looks for the name again and assigns to one outside.
  `tools/scopefuzz.mjs`, which compares hot functions with `eval`, `with` and `arguments`, leaves that out.

**Strict parts of sloppy functions.** All of a class is strict, also what it extends and the computed keys of its members, which belong to the code of the function around it. There the compiler (`FnState.head`)
puts `Op.Strictly` before each instruction that asks whether its function is strict; the interpreter does both as one. Ordinary code has none of that.

**Lengths** that a program can choose are checked before memory is taken: `Vm.fits` refuses a text that is too long before its pieces are put together, and not at the
end, when all memory may be gone.

## Buffers and typed arrays

`Kind.ArrayBuffer` holds a slot into `vm.bufs.data`; the GC frees the slot with the object. Always
call `vm.ta_view(o)` / `vm.dv_view(v)` / `vm.buffer_info(v)` again after anything that can run JS:
they recompute length and out-of-bounds state from the live buffer. The object model functions in
vm.blood ask `ta_key_index(key)` first; anything but `TA_NOT_NUMERIC` is handled by `ta_get`,
`ta_set` or `ta_define` and never reaches ordinary properties or the prototype chain. Buffers may be larger than 4 GB; indices from
4294967295 on are then strings on their way through `PropKey`, so they are slower.

A **growable SharedArrayBuffer** may be made longer by any thread. Its length is beside the mutex of the block, and each engine has the length that it saw
last; `see_growth` looks again, without touching bytes behind the old end. While there is such a buffer, that is done before each instruction of `exec_op` and each native function, and machine code leaves
views that are as long as their buffer to the interpreter (`WORDS_GROWING`): a loop that waits for the other thread may do nothing but look at the length. Numbers and offsets that a program gives are converted
first, and the length asked for afterwards, as a conversion can shrink, detach or grow what it is for.

An **immutable ArrayBuffer** (`--js-immutable-arraybuffer`, off as in Node; `--harmony` and `--js-staging` turn it on, too) has the class
`CLASS_IMMUTABLE_BUFFER` and `detached` set, though its bytes are there. So all machine code, which looks at that byte before it touches any, leaves it to
the slow paths without knowing of it, and costs nothing for ordinary buffers. The slow paths never look at the raw field but ask `buffer_info`, `ta_view` or
`dv_view`, which say `immutable` and not `detached`. Whoever writes elements for a program must ask for that, before it converts any argument; `ta_store`
ignores such writes in any case. Reading one is slower than reading an ordinary buffer, as machine code does not do it.
What is native code in Node writes to them all the same, there and here: `buf.write()`, `fill()` with a text or bytes, `swap16()` and the like of more
than some 32 bytes, `encodeInto()`, `fs.read()`, zlib, and addons, which get the address. `crypto.randomFill()`, `getRandomValues()` and
`http.websocketMask()` refuse, and `copy()` copies nothing. Unlike V8, `setFromHex()` and `setFromBase64()` refuse, and so do assignments to elements
that are not there, as test262 has it. The flag is of the process: contexts and workers made later follow it. `v8.serialize()` has a tag of its own
for them, `C`.

## Modules

- Records live in `vm.mods.recs` (`ModuleRec`). They follow the spec's Link and Evaluate algorithms,
  including cycles and async evaluation order. Records stay for good, except those with an `owner`:
  a `vm.Module` object. These are emptied when the object, the namespace and every function made in
  the module are gone (`mod_mark_owned`, `mod_sweep`). Compiled code is never freed.
- Import phases: a request carries `PH_EVALUATION`, `PH_DEFER` or `PH_SOURCE`. A deferred namespace is
  a second namespace object that evaluates the module when it is first read. `import defer` is always
  accepted, while Node wants a V8 flag for it. No module kind has a source phase object.
- All top-level bindings of a module live in one `Kind.Env`. An imported name is a `BK_IMPORT`
  binding that compiles to `GetImport { cell }`; linking points `vm.mods.cells[cell]` at the
  exporter's (env, slot), which gives live bindings and TDZ checks for free.
- A module has two protos: `init` instantiates hoisted functions at link time, `body` is the code
  (an async function when it contains top-level await).
- Namespace objects are `Kind.ModuleNs`: prop i reads slot `slots[i]` of `envs[i]`. Read them
  through `get`/`get_own_property`, never through `prop_value`.
- **Host hooks** (`module_host.blood`): `host_resolve(specifier, referrer) -> key`,
  `host_load(key, type) -> module id` and `host_import_meta(key, meta)`. Keys are opaque strings.
  `new_synthetic_module` builds JSON, built-in and CommonJS-style modules. Loading is synchronous;
  `import()` links and evaluates in a later job.
- `import()` in a script resolves against `vm.mods.referrers[script]`; eval code inherits its
  caller's referrer.
- **Names of scripts:** the lexer notes where `//# sourceURL=` and `//# sourceMappingURL=` stand (`Ast.url_at`, `map_at`), so
  a text that only looks like one, in a string say, is none. A script has the name it was compiled with and, if it gives
  itself one, a `url`: traces show that, without the offsets that `vm.Script` was given.
- **Our JavaScript for what is C++ or V8 in Node** (SQLite, WebAssembly, addons, messages, Intl) is not in traces, or only as `new NumberFormat (<anonymous>)`:
  `veil_of` in `node_bind.blood` says which modules. So an uncaught error of theirs shows the program's line. Single functions that only make errors are
  hidden with `hideStackFrames`. Errors for callbacks are made with `lateException`, without frames, as the event loop has none that say anything.

## Web APIs and newer library modules

All of these are JavaScript in `lib/`. The only native code is `lockBuffer`: `transfer()` refuses a
buffer marked with it, which protects the pools that short Buffers and strings share.

- **Web streams** (`lib/internal/webstreams/`): state lives in private records, not on the objects.
  Promises that nobody asked for are not made (`record`, `PARKED`, `DEFERRED` in `util.js`), because a
  promise per chunk is what made pipes slow. A stream crosses to another thread as one end of a
  `MessageChannel` (`transfer.js`).
- **`node:vfs`** (`lib/vfs.js`, `lib/internal/vfs/`): providers (memory, real directory, composed) under
  one path API. `mount.js` puts a file system at a path by wrapping the `fs` operations and the file
  lookups of the module loaders, so nothing is paid until something is mounted.
- **Standard streams** (`internal/stdio.js`): the kind of the descriptor decides the class, as in Node: a
  terminal, a socket for pipes and sockets, a file stream. Writes to files and terminals wait until all is written.
  Those to pipes do not, so that a reader who does nothing cannot stop the program. The descriptor stays as it is, as others share it: `write_now`
  asks for each write that it must not wait. What is left at the end of the process goes out then (`settle`), and a turn of the loop that writes more than
  a megabyte waits for a reader who is at work, or else long output would pile up in memory.
- **`fs.glob()`** (`internal/glob.js`): one generator walks the tree and asks for directories; the synchronous
  and the asynchronous form only differ in how they answer it.
- **`perf_hooks`**: `internal/perf_observe.js` keeps entries and observers. Other modules ask
  `hasObserver(type)` before they measure anything. The event loop fills `metrics` in `internal/loop.js`;
  a worker's figures lie in shared memory, so its parent reads them without asking.
- **`node:bench`** (`lib/internal/bench/`): `declare.js` collects suites, `harness.js` runs them and
  takes samples, `stream.js` turns that into records, and `cli.js` runs files in shared or separate
  processes that send their records back.
- **URLPattern** (`internal/urlpattern.js`): tokens, then parts, then a regular expression and the
  normalized pattern. Each component is made canonical by running the URL parser from a chosen state.
- **Fetch** (`lib/internal/fetch/`): `headers.js`, `formdata.js`, `body.js` (a body is a stream, and its
  source while it can be sent again), `request.js`, `response.js`; `fetch.js` follows the steps of the standard (redirects, cookies,
  integrity, decoding), and `eventsource.js` and `websocket.js` make their requests through it.
  Requests go to a dispatcher, an object with `dispatch(options, handler)` as in the package undici: that of a request, or the one for
  all under `Symbol.for('undici.globalDispatcher.2')`, which programs may replace. Ours is in `agent.js`: an `Agent` has a `Pool` for each
  origin, and that a `Client` for each connection, over `connection.js` (HTTP/1.1 with the parser of `node:http`) or
  `connection_h2.js` (over `node:http2`), as the server chose by ALPN. `proxy.js` has the agents for proxies: forwarding, tunnels, SOCKS5, and what
  the environment says. `node:http` is not involved. `channels.js` holds the diagnostics channels. Integrity metadata and `Sec-WebSocket-Accept` are
  verified with the hashes of `node:crypto`.
- **Names of hosts** (`lib/internal/dns/`): a question goes out over one UDP socket for each lookup and server, which the questions for A and AAAA share (`Sockets` in `cares.js`). An error of the socket, as
  that nobody listens there, comes out of whichever call is next, so it is told to all who wait for that socket, and they go on with the next server.
- **What strangers send or could foresee**: `trimOf()` of `internal/util.js` trims texts in linear time, where `/[ ]+$/` starts
  over at each space. `randomBelow()` is for numbers that others must not guess (boundaries of forms, DNS queries, names of
  blobs and temporary folders), which `Math.random()` gives away.
- **What logs show**: programs log sockets, contexts and handles whole. Keys and secrets are therefore in private fields, to which
  no getter of the object leads (`SecureContext`, `TLSWrap`, ECDH and DH), and a handle leads back to its socket by the symbol
  `kOwner` only, or `JSON.stringify(socket)` would go round in circles.
- **Web Locks** (`internal/locks.js`, `src/web_locks.blood`): the process has one list of who holds and who wants which lock, under a mutex. Each thread asks for itself; whoever gives a lock
  back, or ends, hands it on and wakes the loop of the next one, so nobody waits for the main thread.
- **`node:stream/iter`** and **`node:zlib/iter`** (`lib/internal/streams/iter/`, only with
  `--experimental-stream-iter`): iterables of batches of chunks. `from.js` makes any input such an
  iterable, `pull.js` runs transforms and `pipeTo`, `push.js` has the queue with its back-pressure
  policies, `multi.js` broadcast and share, `classic.js` the bridge to classic streams. Library
  iterables are marked `kNormal`, so that they are not checked again. `lib/zlib/iter.js` drives the
  handles of `node:zlib`; `lib/internal/fs/iter.js` adds `pull()`, `pullSync()` and `writer()` to FileHandle.
- **TextDecoder** (`internal/encoding.js`): UTF-8 and Latin-1 are native, single-byte encodings are a table of 128
  characters, and the East Asian ones (`encoding_multibyte.js`) follow ICU down to how many U+FFFD a wrong
  sequence gives. Their tables are packed in `encoding_cjk.js` and unpacked on first use.
- **Host names** (`internal/idna.js`): the mapping of UTS #46 and the rules on joiners and on text from right to left.
  `idna_table.js` has the status, bidi class and joining type of each code point. Both kinds of table are made by asking
  real Node (`tools/gen_encodings.mjs`, `tools/gen_idna.mjs`).
- `internal/globals.js` defines the globals, nearly all of them loaded on first use. `defineLazy` makes an accessor that
  the engine passes off as a data property (`F_LAZY`): whoever looks at its descriptor gets the value.
## Node's module loader

In `lib/internal`, on top of the records above:

| File | Contents |
|---|---|
| `resolve.js` | Resolution for both loaders: package.json, `exports` and `imports`, conditions, package maps, error messages |
| `cjs.js` | `require()` and the `node:module` API |
| `esm.js` | ES modules: one *job* per URL and `type` attribute, translators, `require()` of ES modules, `import.meta` |
| `cjs_lexer.js` | Export names of CommonJS modules, found as cjs-module-lexer finds them |
| `module_hooks.js` | `module.registerHooks()`: synchronous hooks for both loaders |
| `loader_worker.js` | `module.register()` and `--experimental-loader`: asynchronous hooks |
| `source_map.js` | `findSourceMap()`, stack traces with original positions |
| `compile_cache.js` | `module.enableCompileCache()` |
| `typescript.js`, `src/typescript.blood` | Type stripping |
| `run_main.js` | The entry point: file, URL, `--eval`, standard input, `--check` |

- **Loading is synchronous** up to evaluation. Native code that the loader needs is in
  `src/node_module.blood` (`sys` ids 200 to 219).
- **Asynchronous hooks** run in a thread of their own, as in Node. The program sends
  one request at a time and blocks for the answer. Seen from outside: what `register()` passes has to survive structured cloning.
- **The compile cache** (`compile_cache.js`). An entry has what the loader works out from a file before
  running it: whether a file that does not say so is an ES module, the names a CommonJS module
  exports, and TypeScript without its types; and the byte code of the functions that ran (next section). It is used only while the source is unchanged. The
  directory layout, return values and `NODE_DEBUG_NATIVE=COMPILE_CACHE` messages are as in Node, but
  the files cannot be exchanged with Node's. An entry is only written again when a run called many functions that are not in it (`lacksCode`; Node never does). Tools switch
  the cache on for themselves: tsc, webpack, eslint, prettier, vite, vitest, npm, pnpm and rolldown do.
- **TypeScript**: the parser itself accepts types when `Parser.ts` is set, and notes what to remove.
  Every removed character leaves a space (two for one outside the BMP), so lines and columns stay.
  Then the text is parsed again as JavaScript. Where the lines around removed text would join, a `;`
  takes its place; Node does this in fewer places, which can change what a program does. Syntax that
  would need code (enums, namespaces with values, parameter properties, `import x = `) is an error,
  as in Node. Errors that need more than the grammar, such as `override` without a superclass, are not
  reported, and the wording of syntax errors is the engine's. To compare with Node, run
  `module.stripTypeScriptTypes()` in both over a directory of TypeScript files.
- **WebAssembly modules** can be imported like others, and with `import source`; see [WebAssembly](#webassembly).

## The thread pool

What would hold up the event loop is done by threads, up to `UV_THREADPOOL_SIZE` of them (4), which are started when jobs
come: asynchronous `node:fs`, `node:crypto`, WebCrypto, `node:zlib`, and the work of native addons, in one queue as in libuv.

| File | Contents |
|---|---|
| `src/pool.blood` | The queue, the threads, handing jobs over and taking results back, lending bytes |
| `src/pool_files.blood`, `crypto_call.blood` | What the jobs for files and for cryptography do |
| `lib/internal/pool.js` | Jobs for the library: requests, computations made of several jobs, delivery in the poll phase |

- **A job never touches the engine**: no `Vm`, no object, no string or buffer of the heap. It is a `PoolJob`, whose data
  is its own, and belongs to one thread at a time; the queue's mutex decides which. The state of a compressor or a hash moves into
  the job and back. Blood's allocator is made for values that one thread makes and another frees; the threads never
  end, so none of their pages ever changes its owner. They block all signals.
- **Input is copied, or lent from 256 KB on, for files from 16 KB on** (`Vm.lend`), and so is the buffer that a file is read into: the `Vec` of the buffer moves into the pool's `pins`, and the
  buffer keeps one over the same memory, like one of an addon. So it may be detached, transferred or collected meanwhile, and
  the bytes stay until the job is over. Buffers that can change their length, shared memory and memory of WebAssembly are
  copied. The program may write to lent bytes, as in Node, so a job must not count on reading the same twice.
- **Results** are written into the program's buffer by the main thread, when they are delivered.
- **Operations in `lib/`** are `once` (a native call and what to make of its result) or `several` (a generator that yields
  native calls). Both can be done at once, for the functions that end in `Sync`. The generator runs on the main
  thread, so between two calls it may use anything. Calls after the first go to the head of the queue,
  but for what takes several requests in Node (`rm`, `truncate`, `realpath`). Others may work on the same files between two calls: what was
  there a moment ago may be gone, and what was missing may exist.
- **Long jobs on files are done in pieces** (512 KB, or 256 entries of a tree), and the next piece waits behind the other jobs.
  `readFile` is one request up to 512 KB and one for each piece above that, as in Node.
- **What a request found out is told by the loop itself**, not from within the pool's callback (`endRequest`): a stack trace has ten places,
  and those of the runtime take them from the program.
- **What could wait for another process does not take a thread**, unlike in Node: the loop watches pipes and terminals, and tries
  again to open a FIFO that has no reader.
- **At the end of the process** all jobs are waited for, also those that no thread has begun with, as in Node; `process.abort()` does not wait.
- Still on the main thread: `fs.watchFile`, `sqlite.backup()`, `fs.glob`, and the entries that `Dir` hands out one by one.
- `tests/smoke/pool.js` mixes all kinds of jobs at random. Run some hundreds of it after a change here.

## HTTP

- **Scanner** (`src/node_http.blood`, `sys.httpParse`): HTTP/1.1 with the rules, states and error
  names of llhttp 9. Its registers are a `Uint32Array` that the caller owns, so it can stop anywhere
  and go on with the next packet. It returns an event (headers done, a piece of the body, message
  complete, ...), and leaves header names and values in arrays; it never calls JavaScript.
- **`lib/internal/http_parser.js`** makes Node's `HTTPParser` and `ConnectionsList` of it. A server's
  parser *consumes* the socket: it takes over `handle.onread`, so data does not pass through the
  stream. Ticks and promise jobs then run after a piece of the body or of the headers and after the
  packet, but not after "headers complete" and "message complete", as in Node: what follows in the
  same packet may still show that the request was bad. A listener for 'data' or 'readable' on the
  socket gives the handle back.
- **The usual head** takes a shorter way: `sys.httpHead` (`src/node_http_head.blood`) reads the first line and all fields in one pass, if the packet
  has all of them and there is nothing unusual about them, and gives the strings of the message before where the bytes are the same: a
  client sends the same names, and mostly the same values, each time. For anything else it does nothing, and the scanner begins at the same
  place. `sys.headText` likewise writes the head of an answer whose headers are plain texts and integers.
- **Heads that come again.** A client on an open connection sends the same headers each time, and only the first line differs. The last eight sets of headers are kept as bytes
  with what was made of them (`KeptHead`): one comparison of memory replaces reading them. The array of headers is still a new one for each message, as programs may change it. Where
  no head comes a second time, only each sixteenth is kept, so nothing is paid for it.
- **Idle connections** keep one timer object each, which is set again and again instead of being made anew.
- `lib/_http_*.js` hold the messages, server, client and agent. `lib/internal/http.js` has what they
  share: dates, proxies from the environment, options.
- `lib/https.js` is the same over `node:tls`: a server, an agent that keeps sessions, and tunnels through a proxy (`CONNECT`).
- To compare the parser with Node's, feed both the same random input split at random places, and
  compare the callbacks and errors.

## HTTP/2

There is no nghttp2 here: the protocol is bode's own, and written from RFC 9113 and RFC 7541. Where those leave a choice
it does what nghttp2 does as Node uses it, down to the texts in GOAWAY frames, because programs see that.

| File | Contents |
|---|---|
| `src/h2_hpack.blood` | HPACK: tables, Huffman coding, decoder and encoder |
| `src/h2_session.blood` | `H2Session`, one side of a connection: bytes in, events and bytes out |
| `src/node_http2.blood` | The binding (`sys` ids 460 to 479). Sessions are kept by number |
| `lib/internal/http2/binding.js` | What Node's native binding offers: `Http2Session` and `Http2Stream` over a socket's handle |
| `lib/internal/http2/core.js`, `util.js`, `compat.js` | Sessions, streams and servers; headers, options and settings; `Http2ServerRequest` and `Http2ServerResponse` |

- **`H2Session` knows nothing of sockets, and never calls anybody.** `recv()` stops at each event, wherever that is in
  the input, and goes on when it is called again with the same bytes; `send()` works alike. That way JavaScript
  may do anything in answer to an event, such as resetting the stream it is about. What the session wants
  next (to read, to write, to pause) is left in a `Uint32Array` that JavaScript owns, as the HTTP/1 parser does.
- **The path of data.** The session takes over `handle.onread` of the socket. DATA reaches a stream as a view of what
  the socket delivered; written data waits in the stream's queue
  until flow control lets it into the output, where the frames of all streams become one write to the socket.
- **Two lives of a stream**: the protocol's (`open`) and the application's (`app`). A slot is reused when both are over.
- **When things are sent** matters to programs and tests: at the end of what was read, else in a *native immediate*
  (`loop.queueNative()`), which runs after the poll phase and before `setImmediate()`. An RST_STREAM waits for
  data of its stream that was written earlier. `binding.js` follows node_http2.cc in this step by step.
- **Limits against abuse**: memory of a session with everything queued in it (`maxSessionMemory`), pings and settings without an
  answer, streams reset per second, streams refused, invalid frames, frames that carry nothing, CONTINUATION
  frames of a block, size and number of headers, and frames waiting to be sent.
- Over TLS the parent is a `TLSSocket`, chosen by ALPN; `allowHTTP1` hands other connections to `_http_server`.
- **Compare with Node** by feeding both the same frames, mutated and split at random places, and comparing events and the frames
  that come back. Two things differ there for no reason: the order in which streams close
  after a GOAWAY (nghttp2 goes through a hash table), and a `date` that changes in between.

## Workers

Workers are threads of the process (`src/thread.blood`). Each has an engine and an event loop of its own and shares nothing with the others by itself.
`lib/internal/worker.js` gives it a `Link` (below), which carries control messages: the script, standard streams, errors, requests, the exit code.
(Until 2026-12-28 each was a process; the last version that could do both is the merge of `feat/threads-default`.)

- **Messages** (`lib/internal/worker/messaging.js`): `pack()` serializes a value and takes over what is
  transferred. A port is an `End`; the two ends of a channel in one process hand messages over directly, and once
  one of them travels they are joined by a `Link`: a queue for each direction in memory of C, with one mutex, and a pair of sockets (`src/node_link.blood`).
  - Parts of 64 KB and more are lists of bytes of their own in the queue: what was moved, or serialized for this message only, changes hands without a copy, other bytes are copied once, by the sender.
  - Without memory for a message its sender gets a `DataCloneError`, and nothing of it has been detached or sent. If only the receiver lacks it, `messageerror` comes instead of the message. Sizes
    are asked for before they are allocated (`can_allocate`, from 16 MB on), as an allocation that fails ends the process; smaller ones still do that.
    Texts and messages go further (`can_spare`): they ask from 64 KB on and leave 16 MB for all that does not ask. What goes on taking memory in pieces, as when texts are put
    together for a message or for JSON, counts them and asks once for 8 MB (`take_spare`), since asking takes 4 µs. `postMessage`, `structuredClone`, `v8.serialize`,
    `v8.deserialize`, `JSON.stringify` and `buffer.toString()` (from 1 MB on) then throw, where Node ends. Objects, arrays, and texts joined elsewhere still end the process.
    A collection may be what comes next then, so the addresses that its lists need are taken beforehand and given back while it runs (`Vm.spare_take`); nobody writes there, so they take no memory.
  - Messages go through the queue. The socket carries single bytes that wake the loop of the other side, and the descriptors of ports, files and shared memory, sent before the message that they belong to.
    As the kernel closes a socket with whatever it was on its way in, its end also tells that the other side is gone.
  - A byte is sent only if the reader has read the last one. So the reader first reads the socket (`linkHear`) and then takes from the queue (`linkTake`), never the other way round.
    It takes as many as waited after that (`linkWaiting`) and not what comes meanwhile, which wakes it again: where others send without end, the thread would else never get to its timers. Broadcasts do the same (`hubHear`). They are
    taken 64 at a time (`SOME`), and the others wait where they are: each is objects here, and with three hundred thousand of them the first message came after 0.4 s, and collections took longer than the messages.
    `receiveMessageOnPort()` and a second look for more messages leave the socket alone and need no call of the system.
  - Whoever owns a side is noted (`linkMove`), as a side that travels belongs to nobody. The last one to let go of a pair frees it (`linkClose`, and `Vm.release_links` at the end of an engine).

  A frame has 16 bytes in front: length of the body, number of descriptors, 0, kind. Plain data is written by
  `src/node_message.blood`, which knows the common kinds of values and declines the others before anything of the program ran; `internal/serdes.js` then writes
  them, in the same format, that of V8. (The stack of an error may be put together by the program's `Error.prepareStackTrace`: that happens once for each error, whoever writes it.) `v8.serialize()` and `deserialize()` do the same. Large `ArrayBuffer`s of plain data are parts of their own in the
  message and are not written into the frame. A message only waits (`Link.output`) while its descriptors do not fit into the socket.
- **Broadcasts** (`src/broadcast.blood`) go straight from the sender to all threads that listen, whatever the threads between them do: workers hear each other while the main thread waits.
  The process has one list of who listens to which name, and each engine one inbox for all of its channels, with an `eventfd` that wakes its loop only if it was not woken yet. A message is serialized once and
  copied for each inbox; the mutex is held only while the copies are handed out. A channel gets what is sent after it was made. `receiveMessageOnPort()` looks into the inbox, too.
- **SharedArrayBuffer** is `memfd` memory that each engine maps; `Atomics.wait` is a futex. `Atomics.waitAsync` (`src/waits.blood`): the process has one list of all who
  wait so, by the number of the buffer, which stands in its memory, since each engine has it at another address. `notify` takes them from there and wakes their loops.
- **User and groups:** `process.setuid()` and its like go through the C library, which changes all threads before the call returns. This is what a program
  relies on that gives up the rights of root. `tools/roottest.sh`, which needs root, compares it with Node.
- **`terminate()`** sets a word in shared memory, and sends a message in case the thread waits for something to do. The engine looks at that
  word where it looks at deadlines (`sys.stopWhen`), so a loop ends as well, and before each native function (`check_stop` in `call_native`), as a loop
  of long ones would come to the other places seconds later; then the thread ends its own threads, runs the clean-up hooks of
  its addons and exits. What it does outside of JavaScript, such as a call of an addon, is done first, as in Node.
  `tools/threaddeath.mjs` stops threads within all kinds of work, and looks at what they share with others while one of them dies.
- **The web's `Worker`** (`lib/internal/webworker.js`, `--experimental-web-worker`) is an `EventTarget` around such a
  thread, whose global object gets `DedicatedWorkerGlobalScope.prototype` as its prototype.

- **What the system has once per process** and an engine wants for itself is in `Vm.node.own`: arguments, the place of the stack, and the descriptors it opened.
- **Variables of the environment** (`src/thread_env.blood`). Each engine has a block of them with a mutex; that of the main thread stands for those of the C library, which a thread must
  never read past the mutex (`Vm.env_var`). With `env: SHARE_ENV` a worker uses the block of its parent, so a change is seen at once, whatever the other thread is doing. `process.env` works on
  a copy in JavaScript and, only while it is shared, compares the number of changes before each use.
- **What threads read without a lock.** A word that says that something else is there (the address of a new list, the new length of shared memory that has grown, the text of the
  time zone) is written with `publish64` and read with `observe64`, or neither the compiler nor each processor has to keep the order. Words that say nothing but themselves,
  such as "stop", need no such thing: whoever sees them takes the lock then, or comes back later.
- **Descriptors.** An engine closes those it opened and no others, as a number that is closed twice may be a file of another engine by then. Every descriptor
  that a native opens for JavaScript goes through `Vm.fd_num` or `fd_opened`, and every one that it closes through `fd_close` or `fd_closing`; a worker's are closed
  with its engine. Closing one of another thread gives `EBADF`, and `BODE_THREADS=log` prints a line for it: such a line without
  a mistake in the program is one in bode. Reading and writing them works, as in Node. The limit of descriptors is that of all threads together; a
  message whose descriptors do not fit any more is a `messageerror`, and a thread that cannot even get its first one ends with `ERR_WORKER_INIT_FAILED`.
- **No engine ends before the threads that it started.** A thread tells of its end by writing to a descriptor of its parent, which frees the thread's block (`EN_*`) then. If the parent were gone,
  that number could be another worker's socket or end by now: messages would be garbled, and blocks freed while a thread starts with them. `terminate()` can stop the parent's JavaScript
  after any call, also the one that has just started or joined a thread, and with a full heap no JavaScript runs at all. So the engine itself has the list (`children`), and `end_threads` stops
  them and waits, on all ways. `EN_STOP` tells them, and their socket is shut down if they wait for something. `tests/smoke/worker_parents.js` and `tools/threadstress.mjs` look for threads
  and descriptors that are left.
- **The end.** `sys.exit` in a thread is an exception that nothing catches (`end_engine`): it goes through all frames, and `run_engine` gives back what `Vm` does not
  own (`Vm.release`; a new kind of memory known by its address alone has to be added there). The thread ends with its engine, as only
  then what Blood's allocator keeps for it goes back; the last one waits ten seconds for another engine first. Free memory of the C library goes back to the system when half of
  the workers are gone, and at most once a second otherwise, as all threads have to wait for that. Its threads of the pool wait for the next engine that wants some.
- **The start.** A thread begins as the program did: `run_image` makes it an engine from the library's image (below), and `renew` in `internal/moment` finds out what is of this thread:
  options, environment, times, random bytes. Then it waits for the message that says what it is to run. Each thread looks for itself whether its options fit the image (`misfit`), and
  starts the slow way (`run_slowly`) if not, as all do when the program did not begin with the image.
  - *What a module may copy.* Modules in the image are loaded before the thread knows that it is one. Such a module must not copy the state of the thread when it loads. `settledState()` of
    `internal/worker.js` throws there; `worker_threads`, which is in the image, has its values set by `told`. Otherwise a thread would take itself for the program and start
    threads without end. `tests/smoke/worker_state.js` checks what a thread knows of itself, `worker_copies.js` that it has nothing of another one.
- **Shared memory** is a plain mapping and not a block of malloc (`shared_pages`), in the main thread as well.
- **Address space.** Without a limit a thread takes some 800 MB of it, 516 of them for the stack; only what is used takes memory. With `ulimit -v` a stack
  is 1 % of the limit (17 MB at least) and other regions are smaller, too. A thread that does not fit any more ends with `ERR_WORKER_INIT_FAILED` (`thread_fits`). With `ulimit -v 3000000`
  16 threads fit; Node starts one, and the second ends the program.
- **Native addons and `node:ffi`** know their engine by a word that each thread has for itself: see "Several engines" under "Native addons".
- **What threads share, all of it.** Blood has no global variables, so an engine can only reach another one through an address that was handed over. `nm` on the binary shows what is left:
  1.2 KB that can be written to and are not of one thread, all of them Blood's own (the arguments of the program, an empty buffer, whether the processor has certain instructions: written with the same value by whoever is
  first). The rest is in memory that these know:

  | What | Why it is right |
  |---|---|
  | Block of the process, idle threads, their next engine, pools (`thread.blood`, `pool.blood`) | Under its mutex |
  | The library's image | Read-only, and mapped before the first thread starts |
  | Who opened a descriptor: a byte for each | Cleared before `close()`, set after `open()`, and the system gives no number twice in between |
  | TZ | Changed under the mutex of the main thread's variables; all read the address of a new text that is never freed |
  | Variables of the environment (`thread_env.blood`) | The mutex of each block; the last engine that has it frees it |
  | Who holds and who wants which lock (`web_locks.blood`) | One mutex for all, as for channels (`locks_end`) |
  | The queues between two ends of a channel (`node_link.blood`) | The mutex of each pair. Only the owner of a side takes from its queue, so it may look without the lock whether there is something: it was woken after that, or asks again |
  | Who listens to which channel, and the inboxes (`broadcast.blood`) | One mutex for all. An engine leaves the list before its inbox is freed (`hub_end`) |
  | A pool's queue, jobs that are done, thread-safe functions, handles of `uv_async_t` | The mutex of each; the last as in libuv: a word that is set before the loop is woken and cleared before the callback |
  | Loaded addons, the tables that C calls, pins of a `BackingStore` | See the head of `napi_process.blood` and "Several engines"; pins change hands with one `xchg` |
  | `SharedArrayBuffer` | One `memfd`, mapped by each engine; `Atomics` are instructions with `lock` |
  | The event counter in `mirror` and `ids`, the word of `terminate()` | Shared memory with one writer, or `Atomics` |

  Of the C library's functions that work on the whole process: `chdir`, `umask` with a value, `signal`, `sigaction`, `setrlimit`, `mallopt` and `sbrk` are called in the main thread only. `setenv`, `unsetenv`, `tzset` and `getenv`
  need the mutex of the main thread's variables (`Vm.env_bytes`, `Vm.env_change`). A worker calls nothing else that reads them (`strftime`; `localtime_r` does not). `sigprocmask` is about the calling thread, `dlerror` and `errno` are of each thread, `strerror` too since glibc 2.32, and `setuid` and its like change all threads. `process.umask()`
  without a value sets the mask for a moment, in the main thread, as Node does; a worker reads it from `/proc`. Locks of SQLite are those of an open file (`F_OFD_SETLK`) and not of the process, and so hold between threads.

  What is made for all at first use (the block and the libraries of addons) is made with the lock held from the look to the end. ThreadSanitizer cannot find a mistake there, as every access has the lock, and neither can a long run of one program: `tools/threadstress.mjs` with `starts` runs many short ones.

  `blood build --tsan` makes a binary with ThreadSanitizer, which works, with `BODE_JIT=off` for the most part of it. `tools/threadstress.mjs` finds nothing with it but the bytes of descriptors and the pins, whose order it cannot see
  (`TSAN_OPTIONS=suppressions=` a file with `race:fd_note` and `race:v8_leave_pins`). It also tells of programs that
  use a buffer while a file is read into it, as `tests/smoke/lent_reads.js` does: they may, as in Node, and the bytes are held until then.
- **Out of memory.** A worker that reaches its limit ends by unwinding, whatever it filled its memory with, and `Worker` tells `ERR_WORKER_OUT_OF_MEMORY`. In Node that depends on what was being made: one array that
  grows, for example, ends the whole program there.
- **Not contained,** in Node neither: what ends the process in one engine ends all, that is a crash, a failed check of Blood's, and memory that the system does not give. (`exit(70)` belongs to modes for tests.)
- **Speed.** Medians of 3 to 15 rounds on four cores with little other work, on 2026-12-28. Threads take less processor time and less memory than Node's
  from 32 workers on, and leave less behind; Node starts the first workers of a program much sooner, as its library comes compiled, and has messages there in less time.

  | | bode | Node 26 |
  |---|---|---|
  | First worker of a program, ms | 40 | 15 |
  | Processor time of a later one: text / file / ES module, ms | 8.6 / 9.2 / 9.9 | 13.9 / 13.3 / 14.5 |
  | Until it is online / until its end, for a file, ms | 7.2 / 11.2 | 15.7 / 17.6 |
  | 4 / 8 at once until all answer, ms | 62 / 85 | 25 / 51 |
  | 16 / 32 at once, ms | 115 / 168 | 94 / 166 |
  | Memory of each of 1 / 8 / 32, MB | 14.7 / 7.0 / 4.4 | 7.2 / 6.4 / 6.2 |
  | Memory that stays after 1 / 8 / 32, MB | 5 / 22 / 28 | 5 / 37 / 145 |
  | Round trip of a message, us | 35.3 | 20.9 |
- `tests/smoke/threads.js` checks all of this, and `tools/threadstress.mjs` starts and ends thousands of threads that work with files, memory, machine code and the pool.

## Cryptography

**This is a new implementation that nobody has audited. It has been tested, which is not the same. Do not
protect anything with it that matters.** There is no OpenSSL and no other C library in it: the common hash
functions, PBKDF2 over them, scrypt, Argon2, X25519 and Ed25519 come from Blood's `std.crypto`, which calls
itself unaudited too, and the rest is written here.
`process.versions.openssl` names the version whose behaviour is followed, because that is how programs and
Node's tests find out whether there is cryptography.

| File | Contents |
|---|---|
| `src/crypto_hash.blood` | Hashes and extendable outputs behind one `Digest`, HMAC, PBKDF2, HKDF, KMAC, cSHAKE, KangarooTwelve |
| `src/crypto_mac.blood` | Keyed BLAKE2, SipHash |
| `src/crypto_cipher.blood` | AES, triple DES, ChaCha20, all modes, key wrapping, CMAC, GMAC, Poly1305 |
| `src/crypto_blocks.blood` | ARIA, Camellia and SM4, for the same modes |
| `src/crypto_code.blood` | AES and GHASH in machine code, with the processor's instructions for them; sixteen blocks at a time where it has them for 32 bytes (VAES, VPCLMULQDQ) |
| `src/crypto_sha.blood` | SHA-384 and SHA-512 in machine code, for processors with AVX2 and BMI2 |
| `src/crypto_chacha.blood` | ChaCha20 in machine code, eight blocks at a time, for processors with AVX2 |
| `src/crypto_bn.blood` | Montgomery arithmetic for any length, primes |
| `src/crypto_mont.blood` | Montgomery multiplication in machine code, for the usual lengths |
| `src/crypto_fine.blood` | The same with limbs of 52 bits for 1024, 1536 and 2048 bits, the primes of RSA keys, where the processor multiplies those (AVX512-IFMA); powers with it look at the whole table for each window. For keys of 2048 bits both primes at once, as each step of a product waits for the one before |
| `src/crypto_rsa.blood` | RSA with its paddings, finite-field Diffie-Hellman, DSA |
| `src/crypto_ec.blood` | Prime curves in short form, ECDSA, ECDH, SM2 signatures, X448, Ed448, Ed25519 with contexts |
| `src/crypto_p256.blood` | P-256 by itself, as nearly every certificate and handshake uses it: numbers of four words, multiples of the base point from tables. Only verification (`vt_…`), which knows no secret, takes time that depends on its numbers |
| `src/crypto_ec2.blood` | Curves over binary fields: field arithmetic on carry-less products, a Montgomery ladder, ECDSA, ECDH |
| `lib/internal/crypto/curves.js` | The table of curves, and the call into the two files above |
| `src/crypto_pq.blood`, `crypto_slh.blood` | ML-KEM and ML-DSA; SLH-DSA. ML-KEM calculates with sixteen numbers of 16 bits at a time (Montgomery's products, signed) |
| `src/node_crypto.blood` | The binding (`sys` ids 240 to 249). Each call takes and returns bytes; only hashes and ciphers in progress are kept, by number |
| `lib/internal/crypto/keydata.js` | `KeyData`, a record of a key's numbers, and every format it is read from or written to |
| `lib/internal/crypto/keys.js` | KeyObject and CryptoKey, which are handles on such records; key arguments |
| `lib/internal/crypto/der.js`, `x509.js`, `pkcs12.js` | ASN.1, certificates, PKCS#12 |
| `lib/internal/crypto/webidl.js`, `webkeys.js`, `webcrypto.js` | WebCrypto: algorithm dictionaries, what is done with each algorithm, the classes |

- **Asynchronous functions compute in the thread pool** (see "The thread pool"); those of TLS and all that end in `Sync` do it
  at once. What takes long is written once, as a generator that yields the native calls: `runJob` gives them to
  the pool, `perform` calls them. A computation of its own is `CryptoCall` (`src/crypto_call.blood`), with copies of all
  its bytes, which are wiped afterwards. Bytes of the caller that a generator needs after its first call must be copied.
- **Built to run in constant time**, for a given length of input: AES and DES (S-boxes are byte shuffles in a
  register, no table is indexed by a secret), GHASH and Poly1305, all MACs and the comparison of tags,
  Montgomery multiplication and exponentiation (windows, each with a look at the whole table), scalar
  multiplication on all curves (complete or exception-free formulas; the same window method, or a ladder of fixed
  length over binary fields, whose word products are `std.u64.clmul`'s), private RSA
  operations (blinded besides, and checked before the result leaves), ML-KEM, and the arithmetic of
  ML-DSA. ARIA, Camellia and SM4 (`crypto_blocks.blood`) make their S-boxes from the inversion that AES uses, with byte shuffles as well.
  PKCS#1 v1.5 decryption answers wrong padding with a random-looking message, as OpenSSL 3.2 and
  later do. The masks behind this are plain integer operations. Nobody has looked at the machine code for
  all of them, or measured it, so a compiler may have made a branch of one.
- **Machine code** for what costs most: AES in ECB, CBC, CTR and GCM (`aes_kit`), the multiplication under RSA, Diffie-Hellman and the prime curves
  (`mont_kit`), and SHA-384 and SHA-512 where data are hashed or a password is stretched (`sha_kit`; signatures and TLS take Blood's), and ChaCha20 from eight blocks on (`crypto_chacha.blood`). It is written once when first needed, if the processor has the instructions (`Vm.cpu_features`), and replaces a loop of
  the Blood code, which stays for other processors and `--jitless`; both must give the same bytes. It has no branch and no address that depends on a
  secret, only on lengths. After a change compare random input with Node, with and without `--jitless` (`tests/smoke/long_numbers.js`).
  SHA-512 and ChaCha20 have 16 KB of memory of their own (`ShaKit`), mapped without a file. It is written, and only then made readable and executable, never both writable and executable;
  where the system refuses that, or the JIT is off, there is none and the Blood code does the work.
  From 16 words on (RSA, Diffie-Hellman) products are made in blocks of eight by eight words, whose sums stay in registers, and squares have code of their own.
- **Multiples of the base point**: from the fourth use of a curve on there is a table of them (`Curve.make_base`), found by all numbers
  of the curve, since one given by its parameters may share its base point with another. `mul_base` reads every entry of a
  window for each digit and starts from a point with random coordinates, like the general method.
- **Not constant time**:
  - functions named `vt_*`. They are for public numbers, or for ones masked with a random factor.
  - making keys: the search for RSA, DSA and Diffie-Hellman primes, with its sieve, its primality tests and
    the divisions for the private exponent.
  - how often ML-DSA starts a signature again, and the challenge polynomial of a discarded try. The
    reference implementation shows the same.
  - scrypt, Argon2d and the second half of Argon2id, which read memory at places that depend on the
    password by design.
  - everything done to keys in JavaScript: PEM, base64url, hex and DER, dropping leading zeros, checking a
    JWK's `n` against `p * q` with BigInt, the key derivation of PKCS#12 files.
  - the check of CBC padding in a decipher. As in Node, wrong padding is an error the caller can see: use an
    authenticated mode.
- **Secrets in memory**: the native code overwrites its copies of keys when it is done. Buffers and
  KeyObjects on the JavaScript side are ordinary garbage-collected memory, which is neither locked nor
  overwritten. With `--secure-heap` the private keys of Diffie-Hellman and ECDH are elsewhere (`node_secure.blood`): in locked memory between two
  pages that nobody can touch, left out of core dumps and zeroed when the collector frees a key. What does not fit is refused. Arithmetic still works on copies, and
  keys of other kinds stay where they were.
- **Curves with a cofactor**: a point is read when it is on the curve, as in Node, but nothing is computed with it
  before the order of the base point has taken it to infinity. The addition formula for prime fields needs that,
  and a private key must not meet a point of small order.
- **SM2**: as in Node, a key that is made on this curve signs with ECDSA, and one that is read from DER or PEM with
  SM2 (`kind` is `'sm2'`), has no `asymmetricKeyType`, and takes SM3 only.
- **Random numbers** come from `getrandom(2)`, without a generator of our own in between.
- **Stricter than Node** where a check costs nothing: Ed25519 and Ed448 signatures whose key or R has small
  order are refused (as WebCrypto asks), so are ECDSA keys outside of the group of the base point, curves given by
  explicit parameters that are none of those in the table, the point at infinity, a private EC key of 0, RSA keys whose
  parts do not belong together, certificates in BER with open-ended lengths, OCB without a tag, and
  finishing a ChaCha20-Poly1305 decipher that was given no tag. A GCM-SIV decipher gives out no text before it knows the tag.
- **DER is read strictly** (`der.js`): `seq(least, most)` refuses what is left over in a sequence, `int()` and `oid()` refuse padding. `big()` is for the numbers of
  RSA, DSA and Diffie-Hellman, where OpenSSL lets leading zeros pass. Signatures must be the only encoding of their numbers.
- **Nothing is handed out after a failure**: a Diffie-Hellman secret of 0, 1 or p - 1 is an error, and a CCM cipher that refused an update has no tag.
- **Missing**: encryption and key exchange of SM2, engines, FIPS mode (`setFips(true)` throws),
  ciphers of OpenSSL's legacy provider, and keys behind URLs other than `file:`.
- `tools/cryptofuzz.mjs` compares with Node on random and damaged input, `tools/wycheproof.mjs` on the published vectors of known attacks (Project Wycheproof).
- To test a primitive, compare with Node on random input in both directions, with every bit of a signature or
  tag flipped somewhere, and with lengths around the block size. Error texts are compared the same way;
  most of the code in `lib/internal/crypto` that looks odd is there for one of those.

## TLS

**Like the cryptography below it, this is a new implementation that nobody has audited. Do not protect anything
with it that matters.** It speaks TLS 1.3 and 1.2 as client and server, and 1.0 and 1.1 only where a program asks
for them with `@SECLEVEL=0`, as Node does. No OpenSSL is involved. The old curves of RFC 8422 and Brainpool's are there for
programs that name them in `ecdhCurve`, as far as the security level lets them.

| File | Contents |
|---|---|
| `src/tls_record.blood` | Protection of records: AES-GCM (`GcmKey` of `crypto_cipher.blood`: what follows from a key is computed once for a connection), ChaCha20-Poly1305, AES-CBC with HMAC; the PRF of TLS 1.2 and `HKDF-Expand-Label` |
| `src/node_tls.blood` | The binding (`sys` ids 400 to 439). One call seals or opens as much as there is; keys of a direction are kept by number, with their record counter |
| `lib/internal/tls/engine.js` | `Connection`: one side as a machine that is given bytes and gives bytes. Records, alerts, key changes, renegotiation |
| `lib/internal/tls/client.js`, `server.js` | The handshakes, as generators that ask for one message at a time |
| `lib/internal/tls/peer.js`, `verify.js`, `roots.js` | Certificates and signatures of the other side; chains, name constraints, revocation lists; the trusted roots |
| `lib/internal/tls/context.js`, `session.js`, `ciphers.js`, `groups.js`, `schemes.js` | `SecureContext`, sessions and tickets, and what can be negotiated. Lists of ciphers may name suites without encryption and SRP, as in Node, but these are never offered or taken, at no level of security |
| `lib/internal/tls/wrap.js` | `TLSWrap`, the handle: a `Connection` between a socket and the stream below it |
| `lib/internal/tls/socket.js`, `common.js` | `TLSSocket`, `Server`, `connect()`, `createSecureContext()` |
| `lib/internal/js_stream_socket.js` | A socket over any Duplex, so that TLS can run over it, or over other TLS |

- **`Connection` knows nothing of sockets**: `feed()` and `read()`, `write()` and `takeOutput()`, and hooks for what a
  program may decide (certificate, ALPN, PSK, sessions). Other protocols can use it as it is.
- **Order**. A handshake asks for the types of message that may come next, and anything else ends the
  connection. Keys only change when no part of a message is left over. The first error is final: it is told to
  the other side, the keys are wiped, and nothing is read or written any more.
- **Always checked**: CertificateVerify or the signed key exchange, Finished and PSK binders (compared in constant
  time), the marks of a downgrade in the server's random, TLS_FALLBACK_SCSV, extensions nobody asked for, shares
  that are not on the curve or lead to a secret of zero. A client insists on secure renegotiation.
  Limits exist for the size of chains, for empty records, warnings and key updates in a row, and for each type of message
  (`kMostMessage`, as in OpenSSL). Type and size are looked at before the rest of a message is there, and one that comes in
  many pieces costs no more than in one.
- **Hellos and errors are OpenSSL's**: the same extensions in the same order, checks in the same order, and the code of the error is that of the first thing wrong. So a peer
  cannot tell bode from Node by them, and `tools/tlsfuzz.mjs` can damage the same byte in both; what stays different is in its `known()`, with the reasons. Where OpenSSL lets pass what
  a standard forbids (a server's answer with an extension that nobody knows), the standard counts. `tests/smoke/tls_damaged.js` has 170 changed messages with what Node says of each.
- **CBC and RSA key transport** exist because Node has them. The MAC and padding of CBC are checked without
  branches on either, over a number of hash blocks that does not depend on them. A premaster secret that does not
  decrypt is replaced by a random one, so that it only shows in Finished. RSA key transport passes through
  JavaScript, where nothing promises constant time: prefer the defaults, which are ECDHE with an AEAD.
- **Verification follows OpenSSL**, in the order of its checks and in which error is reported when there are
  several. As in Node the engine finishes a handshake with a certificate it does not trust, and notes why;
  `socket.js` then ends the connection unless `rejectUnauthorized` is false. How strong a signature is comes from
  `signedBits()`, which knows the hash inside RSA-PSS; what it does not know has no strength. A revocation list counts only
  for certificates that it covers (`Crl.covers()`: issuer, key, kind, place), and one that is limited in ways not known here for none.
- **A name of a key agreed on elsewhere is a text.** Tickets come in the same field; bytes that are no text never reach `pskCallback`.
- **The root certificates are Mozilla's**, as in Node, and not the system's: `root_certs.js` has those that Mozilla trusts for servers, in the order and the version of NSS that Node
  has. `tools/gen_roots.mjs` makes it, and has to be run with the new version when Node takes one. The file is only read when something asks for the roots, so it costs a start nothing. What else
  counts is in `roots.js`: `--use-system-ca` adds the file of `SSL_CERT_FILE` and all files of the folder `SSL_CERT_DIR` (else `/etc/ssl/cert.pem` and `/etc/ssl/certs`), `--use-openssl-ca` takes what OpenSSL finds
  there *instead* of Mozilla's, `NODE_EXTRA_CA_CERTS` always comes on top, and `tls.setDefaultCACertificates()` replaces all. A file is read up to its first damaged certificate.
  Mozilla distrusts some roots only for certificates made after a certain day; like Node, bode knows nothing of these days. `tests/smoke/tls_roots.js` has the rules, with what Node prints.
- **Sessions** are bound to the name of the server on the client's side, and to the name and
  `sessionIdContext` on the server's. Early data (0-RTT) is neither offered nor taken.
- **Certificates are read once** (`certOf()`, and `Recent` for the texts of `ca`): the same ones come with every connection, and in a short program
  reading them again costs more than all arithmetic. Only what follows from their bytes alone is kept with them: their parts, names in the form in which they are compared, and
  that the signature is that of a certain key. Times, revocation, purpose, level, blocked keys and trust are looked at for each connection.
  So nothing of a `Cert` may ever be given to a program but copies (`tests/smoke/tls_kept_certs.js`).
- **What stays with a connection or a session is a copy of its own** (`copyOf`): a small `Buffer` is a piece of a pool of
  64 KB and keeps all of it (`tests/smoke/tls_memory.js`).
- **Handshakes run on the main thread**, as in Node, so those with large RSA keys hold up other connections.
- **Events have Node's timing**, and tests depend on it: callbacks for the ClientHello and the certificate come from the
  event loop and not from within the read; a write is reported done before the next read; ticks do not run
  between two callbacks when a stream written in JavaScript is underneath (`nested()` in `wrap.js`).
- **Rare suites of TLS 1.2**: ARIA and Camellia are offered last, as by Node. Certificates with DSA work with a server that has `dhparam`. Suites without
  certificates (`ADH`, `AECDH`) only with `@SECLEVEL=0`: such a connection is never `authorized`. In TLS 1.0 an empty record goes ahead of each with data.
- **Missing**: SRP, which nobody can use from Node either, as there is no way to give it a name and a password; suites without encryption (NULL), which are
  refused where they are asked for; engines, `openssl.cnf`, DTLS and QUIC. `enableTrace` prints messages as bytes, without OpenSSL's explanations.
- To test it, run the same program with Node on either side, and `openssl s_client` and `s_server`. For
  the rest take two `Connection`s in one process (`--expose-internals`) and change what passes between them: every
  message dropped, doubled, swapped, renamed, cut and with bits flipped, once with and once without a transcript that
  agrees with the change. Broken chains are best compared with what Node says about them.

## Node modules: zlib, dgram, readline, repl

- **zlib**. `lib/zlib.js` holds the stream classes and one-shot helpers, `lib/internal/zlib_handle.js`
  the handles they drive (`init`, `write`, `writeSync`, `params`, `reset`, `close`), and
  `node_zlib.blood` the native streams in `vm.node.zstreams`, addressed by number. A write takes a flush
  operation, input and room for output, and answers with what is left of both. Asynchronous writes are
  jobs of the thread pool, one at a time for each stream.
  - A decoder keeps a copy of its input and gives back what it has not read when the room for output is used up. So a write hands it 32 KB at a time: with all of a
    large input, each of the many calls of `gunzipSync()` would copy what is left of it (npm unpacks packages that way).
  - `node_deflate.blood` gives the same bytes as Node's zlib, at all levels, strategies and sizes of window, with
    dictionaries, flushes and changes of level in between; `node tools/zlibfuzz.mjs` compares them. So one write is one call
    of `deflate()`, with the room for output that Node has: with level 0 and after flushes it decides about the bytes.
    What happens for each byte is in free functions over slices and locals, not in methods over the fields of the stream, which are
    read and stored each time.
    `node_inflate.blood` is the way back: an entry of its tables has all that a code stands for (a literal, or a length or distance with its
    extra bits), and codes come from a word of 64 bits that is filled up. `node_brotli.blood` has a resumable
    decoder and an LZ77 encoder; its tables and dictionary are in `brotli_tables.blood`.
  - `gzipSync(data)` and the like, without options and with up to 1 MB, make no stream: `sys.zlibOnce` does all in one call, with
    the tables of the last one (`vm.node.deflater`), whose window is cleared first: bytes behind the end of the input would change what is
    found. It gives undefined wherever something is odd or wrong, as damaged input, a length that is not the true one, a lowered `kMaxLength`
    or a hook that watches streams, and then a stream does it and throws what Node throws.
  - **Zstandard.** The encoder is our own, in `src/zstd/` (`namespace bode.zstd`), and follows the reference encoder
    (zstd 1.6) so closely that real Node's output is its test: levels, parameters, streams, flushes and checksums give the
    same bytes. Only the sizes are about the same for input longer than the window (the reference has it in a ring and
    searches the part before the seam in another way; here `Encoder.slide` moves one buffer), with dictionaries (here they
    are simply put before the input), and with long distance matching (`far.blood` has random numbers of its own).
    `params.blood` says what a level means for a size; `match.blood`, `lazy.blood` and `optimal.blood` find the sequences;
    `sequences.blood` and `entropy.blood` write them; `split.blood` and `Encoder.divide` decide where blocks end. When a
    change makes the bytes differ from Node's with input inside the window, the change is wrong. The decoder is
    `std.compress.zstd`; `ZstdUnpack` walks the frame format itself to hand it exactly one frame at a time.
    What Blood's decoder does not tell apart, `ZstdUnpack.fault_of` finds out once a frame is wrong, as errors have their codes in Node. Three things stay different. Literals in four
    streams of which something is left over are refused, as RFC 8878 (4.2.2) says. Node reads them where the processor has BMI2, and gives wrong data if the frame has no checksum;
    on older processors it refuses them, too. A sequence that goes beyond the frame and has a wrong offset as well is `corruption_detected` here, and `dstSize_tooSmall` in Node. And a frame
    without content that is cut off before the one byte of its block is `unexpected end of file`.
  - **ZIP archives** (`lib/internal/zip/`): `format.js` reads and builds the records, `entry.js` has
    `ZipEntry` and `archive.js` the archives over it. What works on files is written once, as generators
    that yield file operations; `io.js` runs them with `fs` calls that block or with promises.
    `lib/internal/vfs/providers/zip.js` mounts an archive. An archive may come from a stranger: whether a folder
    is there is looked up among sorted names (`Members`), not by going through all members, and the sum of a name is made once, however many
    extra fields want it.
- **dgram**. `lib/internal/udp_handle.js` does everything through `sys.sock()`: options are
  `setsockopt` calls with bytes laid out in JS. Datagrams that do not fit into the socket's buffer
  wait in `queue` until poll reports room.
- **readline**. `lib/internal/readline/interface.js` is the one line editor; readline, readline/promises
  and the REPL extend it. `lib/internal/readline/keys.js` has the escape sequences both ways.
  `lib/internal/repl/history.js` keeps entries newest first; an entry of several lines is stored
  reversed and joined by `\r`, the format of Node's history file.
- **repl**. `lib/repl.js` is the server; `lib/internal/repl/` has its parts. `cli.js` starts the prompt
  of `bode` itself (`-i`, or no script and a terminal on standard input).
  - `evaluate.js` compiles input. Whether more lines could complete it is the parser's answer
    (`syntax_state` in `parser.blood`): the failing token is the end of the source, or the source ends
    inside a template, comment or continued string.
  - Input with `await` outside functions is not rewritten. `parse_with_await` parses it as a script in
    which `await` is an operator, and the script's top-level function is compiled as an async one. Its
    `let`, `const` and `class` names are then plain variables that exist from the start
    (`GlobalDecls.is_repl`), so that a rejected `await` leaves them usable. It returns
    `[value of the last expression]`, because a bare promise would be unwrapped.
  - Errors thrown later by code from the prompt find their REPL through an `AsyncLocalStorage`.
  - Completion works on tokens (`tokens.js`), follows properties one by one, and stops at getters and
    proxies. There are no previews of results: they need evaluation free of side effects.
- **Terminals**. `node_repl.blood` also switches raw mode and reads the window size. The first mode seen
  is restored when the process exits.
- **os**. `node_host.blood` asks libc for the addresses of the interfaces (`getifaddrs`) and for a user (`getpwuid_r`, for those that
  `/etc/passwd` does not list); the rest is read from `/proc`. How many processors and how much memory the process may use, by its
  affinity and its control group, is in `lib/internal/memory_limits.js`.

## Intl

`Intl` and the locale-dependent methods of `Number`, `BigInt`, `Date`, `String` and arrays are written in JavaScript, in
`lib/internal/intl/`; the bare engine (`--engine`) has none of it. `index.js` puts them into a global object: the
`Intl` object is made when it is first looked at, the methods load what they need when called. Contexts of `node:vm` have
`Intl` and `WebAssembly` of their own: `lib/internal/context_library.js` runs in the realm of the context and loads these modules there
again when they are first needed. Tables stay those of the main realm, and so do the objects that `internal/shared_objects.js` knows.
The other way round, `Realm.temporal_locale` is the function behind `toLocaleString` of a context's Temporal objects, so that its errors are the context's own.
Such modules may use nothing but names of the language, as `Buffer` and the timers do not exist there; `tools/lint_lib.mjs` looks.

- **Data:** `tools/gen_intl.mjs` asks the `Intl` of Node.js for what CLDR says, by formatting samples and looking at the
  parts. There is a file per language, `locales/<language>.js`: `[base, variants]`, where the base is JSON, deflated and
  in base64 (English is a plain object), and each regional variant is only what differs from the base or from another
  variant. `shared.js` has what is the same everywhere. `node tools/gen_intl.mjs de fr shared` makes some of the
  files anew.
- **Which locales there are**, their likely scripts and regions, week and hour rules and collations are in `tags.js`
  (`node tools/gen_intl.mjs tags`). The classes do not have the same locales: `resolveLocale` and `supportedLocalesOf` are
  told which class asks.
- **Numbers** are decimal digit strings with an exponent, never doubles, so big decimals and BigInts stay exact.
  How a language writes them is decided as in ICU, by ICU's own data, which `tools/gen_numbers.mjs` takes out of Node's binary: `numbers/<language>.js` has signs, patterns, short
  forms and currencies for the language and its regions, each only with what differs from what it inherits (`parents.js`; `chains.js` goes along these). `numerals.js` looks up what
  a number needs, `number.js` does what ICU's `number_*.cpp` and V8 do: rounding, patterns, affixes, spaces and what the two ends of a range share. Names of units and currencies are in `locales/`.
  `rules.js` has the rules for plurals and their ranges as ICU has them; `plurals.js` makes functions of them, when a language is first asked for.
  `tools/numfuzz.mjs` compares numbers, plural forms and relative times with Node, in all locales. Left out there, as Node gives garbage: doubles of more than 14 digits with a `roundingIncrement`, which it cuts before it rounds, exponents in digits of two code units (Adlam, Chakma), which it takes apart, ranges in
  Persian, Arabic or Marathi with Latin digits asked for as an option, whose digits it writes as if they had not been, and names of currencies in patterns that a region has for its currency.
- **Dates:** which fields a program asks for, and how a language writes them, is decided as in ICU, by ICU's own patterns. `tools/gen_dates.mjs` takes them from the data
  in Node's binary: `dates/<language>.js` has them for the language and its regions, each only with what differs from what it inherits (`usual` for the Gregorian calendar,
  the default one and the names of fields, `others` for the rest, unpacked when first asked for); `dates/root.js` also has who inherits from whom, the periods of the day and the
  first days of the Japanese eras. `patterns.js` does what ICU's DateTimePatternGenerator and DateIntervalFormat do: the nearest of the known skeletons, its fields made longer or
  shorter, missing ones added, dates and times joined; for ranges the pattern for the largest field that differs, or both dates in full. `datetime.js` does what V8 adds:
  skeletons out of options, hour cycles, styles, the kinds of Temporal and which part of a range comes from which end.
  `zones.js` finds the names of zones as ICU's TimeZoneNames and TimeZoneGenericNames do, in ICU's own data, which `tools/gen_zone_names.mjs` takes out of Node's binary: `zones/<language>.js` has the
  names and cities, `places.js` the country of each zone and which names it had in common with others at which times. Zones themselves are those of Temporal. So that `Date` agrees,
  `TZ` is given to libc under a name that exists in the system.
- **Calendars** other than the Gregorian: `calendar.js` turns a day into the fields of a calendar (`sys.temporal(6)` for
  most); names, patterns and eras of the calendars come from `dates/`, too.
  `tools/datefuzz.mjs` compares all of this with Node, in all locales. Some things stay different, as test262 wants what the standard says and V8 does not do it: Chinese and Korean
  dates are those of Temporal (see below), and objects of Temporal before 1582 are shown in the calendar that they are in, where V8 takes the days for Julian ones. The others are marked
  with "STANDARD" in `datetime.js`, one line each, and left out by `standard()` in the fuzzer: for objects of Temporal, `era` alone comes with the usual fields, `hour12` and `hourCycle`
  count without `hour`, too, a style without fields that the object lacks is shown as it is, and a date with time that the time zone skips stays what it is; for all values, `hour12: true` in `en-US-u-hc-h23` gives a time style the width it has in `en-US`.
- The `calendar` options `islamic` and `islamic-rgsa` work as they do in V8, though test262 wants them to be ignored.
- **Collation** (`src/collation.blood`, tables in `src/collation.bin`, 2.6 MB, made by `tools/gen_collation.mjs` from the data in Node's binary): ICU's own tables, in a section `.bode_collation`
  of the binary that is mapped when a text first needs it. `collator.js` chooses the table for a language and a way to sort, and puts it and the options into one number, the
  key; `sys.collate(key, a, b)` does the rest. `localeCompare` is a native that calls the library only until it has the key of the usual collator (`sys.sortBy`), as the way there took most of its time. There are three ways. ASCII in languages that sort it as the root does needs no table: its order is a list in the code. Characters with one weight,
  whatever stands beside them, come from a list for each collator (`near`). All others go through the tables (`compare_all`): characters are taken apart (NFD) in pieces, and weighed only as far as
  the texts are alike. Contractions with marks between them follow ICU, and so does where a comparison begins after what both texts have in common (`Sorter.begin`): with marks
  that count nothing or accents counted from the end this can be seen, and then the order is as inconsistent as Node's. A binary without the section sorts by `TextTables.collate`, which is only like it.
  The first way is there in machine code too (`jit_shared_collate`): it goes on from where the texts differ first, and gives everything that is not plain ASCII, or is a digit that counts as a number, back to the native.
  `tools/collationfuzz.mjs` compares the places of all characters, and random texts in all languages with all options, with Node.
  In Japanese, ICU contradicts itself where two texts share a voicing mark and an iteration mark or a long mark (ゝ, ヾ, ー) follows it in one of them; bode gives the order that ICU gives to both taken apart, and the tool counts these.
- **Segmenter:** the rules of UAX 29, for words
  as ICU has them: what a rule takes for one word is split further by a dictionary if it is Chinese, Japanese, Thai, Lao, Khmer or Burmese.
- **Usual numbers** go a short way: `usual` in `number.js` writes numbers below 10^15 as texts, without parts, if a program asks for no other rounding or signs than the usual: plain ones, money, percentages,
  units and compact ones. What stands around the digits is taken from the long way. Whole numbers find their plural form in a list that each language fills when it is first asked
  (`selectWhole`), and those from 2,000 on share it with smaller ones where only their last three digits count. `toLocaleString` keeps the settings of each locale if it gets no options. `numbers_of_languages` and `short_ways_of_intl` hold both ways against each other, and against Node.
  `PluralRules` takes BigInts and decimals as texts exactly, as the standard and test262 have it ("STANDARD" in `number.js`); V8 refuses the ones and makes doubles of the others.
- **Dictionaries of words** (`src/words.bin`, 3 MB, made by `tools/gen_words.mjs` from the data in Node's binary): tries of ICU, which `src/words.blood` walks without
  unpacking them. `sys.wordBreaks(text, kind)` gives the places where words begin: for Chinese and Japanese the cheapest way through the text, by the costs in the
  dictionary; for the others the way that looks up to three words ahead, as ICU's. Both take time that grows with the length of the text only.
  `tools/gen_image.mjs` adds the file to the binary as a section `.bode_words`, beside the library's image. It is mapped when a text first needs it, so other programs read
  nothing of it. (As a literal in Blood, 2 MB took a gigabyte of memory to compile.)
- `Date.prototype.toString` names the local zone from a table in the engine; for zones that are not in it, and if the
  environment's language isn't English, it asks a function the library sets (`sys.setZoneName`).

`node tools/test262.mjs intl402` runs the tests in the whole runtime, through `tools/test262_host.js`.

## Temporal

The calculations are in Blood, in `src/temporal_*.blood`, and know nothing of the engine; `b_temporal.blood` has the
classes and `temporal_read.blood` reads their arguments, with the order of property reads that the standard gives.

- **Installed when first used.** The global `Temporal` and `Date.prototype.toTemporalInstant` are the only things made at
  the start. The classes and their prototypes are made when one of them is looked at.
- **Objects** are `Kind.Temporal`: a day number, the time of the day in nanoseconds, a calendar and a zone; durations are
  ten numbers. `temporal_math.blood` has the 128-bit integers for what doesn't fit 64 bits. Nothing exact is ever a double:
  `total()` divides integers and rounds once.
- **Time zones** (`temporal_zone.blood`) come with bode, as Node's come with ICU: what a container has below `/usr/share/zoneinfo`, if anything, does not
  matter. `tools/gen_zones.mjs` asks Node for the names, the changes of the clocks, what each time is called and the zones of the regions, and writes
  `zone_names.blood` and `zone_data.blood` (its head describes the format). A zone is a number: an offset, or an index into `vm`'s list of zones, where one is put when it is first asked for. The identifier that a program
  gave is kept, and equality follows the links.
- **The zone of the environment** is one for `Date`, Intl and Temporal: `vm.here_zone()`, found again after `TZ` changed. The rules for `TZ` are ICU's, not
  those of the C library (`Zones.environment`). `Date` remembers between which two changes of the clocks it was last, and so rarely looks anything up. The C
  library knows `TZ`, too, for addons and SQLite's `localtime`, which reads the system's files in Node as well.
- **Calendars** (`temporal_calendar.blood`): a day number to a date and back, by rule. Three need tables
  (`tools/gen_calendar_tables.mjs`): the Chinese and Korean ones for 1900 to 2102, Umm al-Qura for 1300 to 1600 AH, and
  the years in which the Persian calendar leaves its rule. Outside of the tables Chinese and Korean years come from mean
  new moons and solar terms, as in ICU4X, which V8 uses, and not from the moon's true place.
- **Agreement with Node.js 26:** 8,000 random days in each of the 16 calendars over the whole range of Temporal (about
  years -271821 to 275760) give the same dates, and random sums, differences, roundings and changes of daylight saving time
  the same results. `Intl.DateTimeFormat` in Node.js uses ICU's own astronomy for Chinese and Korean dates, which gives
  other days than its Temporal for some dates, mostly far away; here both use Temporal's, as test262 wants.
- **Strings:** V8 takes text after the brackets of a month and day or a year and month (`0127[UTC]x`), and refuses times
  with an offset that begin like a month (`0809+05`). It takes any last character in the name of a zone, where only the zone of the text is not needed (`[Asia/Calcutta ]`, `[A/]`), a digit after its `/`,
  and refuses notes whose key or value has a single character (`[x=yy]`). A duration may have a part twice there (`P1Y2M3M`). We follow the standard. Error messages are V8's, also for the texts that only bode refuses.
- `sys.temporal(what, ...)` in `temporal_intl.blood` is what `lib/internal/intl` takes from here.

`lib/` is embedded by generated files, `node_lib.blood` and `node_lib_0.blood` to `node_lib_7.blood`, of which only those that changed are compiled again.

## SQLite and Web Storage

The database engine is our own: SQLite in Blood, in `src/sql/` (`namespace bode.sql`). It keeps SQLite's file format,
SQL, messages, authorizer calls and opcode names, so that files, tests and `EXPLAIN` fit. The version it says it is
(`sqlite_version()`, `sqlite_source_id()`) is that of the SQLite in Node 26, whose behaviour it follows.
It replaced `bsqlite`, the package that comes with the toolchain; no code of that is left.

| File in `src/sql` | Contents |
|---|---|
| `os`, `pager`, `side`, `wal`, `btree`, `btree_edit` | Files and locks, journals and savepoints, pages that do not fit into memory, the write-ahead log, trees |
| `lex`, `parse`, `ast` | Text to a tree of numbered nodes |
| `schema`, `conn`, `attach`, `ddl`, `alter`, `maint`, `check`, `pragma` | The schema, connections, everything that changes or examines it |
| `resolve`, `gen`, `expr`, `select`, `flatten`, `where`, `whereloop`, `aggregate`, `window`, `dml`, `trigger` | The compiler: names, the planner, code |
| `ops`, `vm`, `value`, `number`, `agg`, `func`, `func_table`, `printf`, `date`, `json` | The machine, values and functions |
| `vtab`, `fts*`, `rtree`, `geopoly` | Virtual tables: those of the program, `pragma_*`, `json_each`, `dbstat`, FTS3, 4 and 5, R-trees |
| `session` | Changesets |
| `api` | What `src/node_sqlite.blood` (`sys` ids 340 to 379) uses |

| File in `lib/internal` | Contents |
|---|---|
| `sqlite.js` | Databases, statements, iterators, tag stores, limits |
| `sqlite_functions.js` | Functions, aggregates and modules in JavaScript |
| `sqlite_session.js`, `sqlite_backup.js` | Sessions and applying changesets; `backup()`, whose steps only count pages: the last one reads them all, so it ends whoever writes meanwhile (Node's begins again when another connection does) |
| `webstorage.js`, `sqlite_storage.js` | `Storage` in memory, and `localStorage` in a file |

- **The engine never calls JavaScript.** `Conn.step` returns `ST_HOST` when it needs a function, an aggregate, a module or
  the authorizer of the program; the host answers and steps again. `Conn.prepare` fails with `NEED_AUTH` for each question
  to the authorizer and is repeated with the answers so far. Only where the engine runs SQL for itself (the content
  table of an FTS table that is a view with such a function, `compress=` of FTS4) it cannot stop, and says so.
- **Order of writes** is SQLite's: journal, its directory, database, end of the journal, with a sync between them as
  `PRAGMA synchronous` says. Locks are those of SQLite too, so other programs may have the file open.
  A commit first waits until nobody reads any of the files. If that takes too long nothing has happened yet, and `COMMIT` can be tried again;
  if a write fails later, what was written goes back into each file, from its journal or from memory. So several attached files change together or not at all, except with a log, as in SQLite.
- **Files beside a database** (log, its index, journal) hold what is in it, so they get its permissions and, made by root, its owner (`os_open_beside`). A log that belongs to somebody else can be
  read without writing anything: through the index of a program that is at work with it (`Wal.shm_ro`), else through one of our own in memory, made anew when the log has grown (`Wal.aside`).
- **What small statements cost** is mostly their start and end, so nothing is made anew there: registers, cursors and their buffers stay with the statement for its next run
  (`Conn.start`, `VCur.clear`, which must name every field), and the empty structure that stands in the list while a statement runs is kept too (`take_out`). A `Vdbe` lies in a list of one, so that only a handle moves. One call of a native binds, runs and gives the result.
- **Rows at the end** are inserted without a walk from the root. A cursor notes that it is on the last row, or what its last seek found (`NEAR_END`, `NEAR_ROW` in `btree.blood`), which `NewRowid`, `NotExists` and `Insert`
  use one after the other. That holds as long as nobody else changes the tree: each change counts in `Bt.edits` (`Bt.changes`), so whatever is new and writes into trees must call it. Entries of indexes do the same: `NoConflict` and `Found` note the key (`NEAR_KEY`),
  and the `IdxInsert` of the same registers goes there. The free bytes of a page are counted, with the checks of its free blocks, once after it was read (`Page.free`); `new_cell` and `drop_cell` keep the number.
- **Many rows are changed in one pass** (`Where.one_pass` 2), as in SQLite and in its order: the loop goes on from where `Insert` or `Delete` leaves its cursor, on the row or with its key. Not if the index of the loop
  changes, nor with triggers, foreign keys or a subquery in `WHERE`: then the rowids are collected first. `DISTINCT` over an index with long runs of the same value searches for the next one (`Gen.told_by`).
- **Registers are written in place.** A `Val` that a function gives back goes through the memory in parts and is read in one piece, which the processor waits for; so `Conn.column` gets the register and writes there.
- **A large transaction** does not stay in memory: pages that it changed, and older contents that a savepoint may need again, go to
  a temporary file without a name (`src/sql/side.blood`) once they take more than 16 MB, or what `PRAGMA cache_size` allows. SQLite writes such pages to the
  database itself and needs an exclusive lock from then on; here others can read until the commit, which copies the pages.
- **The planner** follows `where.c` with its costs, because the order of rows without `ORDER BY` is visible, and `EXPLAIN QUERY PLAN` gives the same lines but for rare cases
  (`tests/smoke/sqlite_plans.js`). It has no `STAT4`, and filters (`Filter`, `FilterAdd`) only before automatic indexes and sets of `IN`.
- **A large row** is read only as far as somebody asks: `load_row` takes the beginning, `Conn.column` the rest of what it needs (`Bt.data_at`), and `length()`, `typeof()` and `IS NULL` of a
  column do not read it at all (`COL_*` in `p5` of `Column`). So `row` may be shorter than `size`; whoever needs the whole record calls `Conn.whole_row`.
  A record that lies in one page as a whole is not copied at all: `VCur.direct` says where in the page it begins, and `Conn.in_page` whether that still holds. Whoever reads columns asks `Conn.look` first.
- **`UPDATE` leaves alone what it does not touch**: only the indexes whose columns change are opened, and columns that no index, check, trigger or `RETURNING` reads go from the old
  record to the new one as bytes (`Gen.unread`, `ChangedRecord`). Whatever is new and reads the registers of the new row must be named in `Gen.unread` or be one of its conditions.
- **`count(*)` over a range of an index** counts the entries within a page in one step (`Bt.count_run`; `link` marks such loops in `p5` of `IdxGT` and `IdxGE`).
- **After a `DROP` the numbers stay** that the planner knew of the other tables and indexes (`Db.again(true)`, `keep_numbers`), as in SQLite, which does not read the schema again there. All else that
  reads it again takes them from `sqlite_stat1`.
- While a program runs, its place is in a local variable (`npc` in `Conn.run`): what sets or reads `v.pc` elsewhere needs it handed over, as `Program` and the virtual tables do.
- **`ORDER BY` with `LIMIT`** keeps only the rows that can still be among the first (`SorterRoom`), and computes the columns of a row only if it is kept.
- **Of FTS5** an index is written without doclist-indexes, merges are done at once and not in steps, and deleting
  securely merges everything. FTS4's automerge joins whole levels. SQLite reads all of it, and the other way round.
- **Not there**: extensions in C (`loadExtension()` fails), shared cache of databases in memory, the `memdb` VFS, and
  RBU, although `PRAGMA compile_options` lists it as Node's does.
- **The authorizer** hears of what the program's statement does, not of the statements that SQLite runs for itself in
  `ALTER TABLE`, `VACUUM`, `ANALYZE` and FTS tables.
- **Damaged files** are input like any other. A record is only read through what checks its header against the size of its cell
  (`VCur.find_col()` and `Bt.data_at()`, `record_sound()` in `value.blood`); columns before the damage are still given, those behind it are the error
  "database disk image is malformed". `REINDEX`, `DELETE` without `WHERE`, `DROP` and FTS5's `'rebuild'` step over damaged cells, as they are how such a file is
  repaired. `PRAGMA integrity_check` gives SQLite's messages in its order, which is that of its hash table of names (`Db.order()`).
  Where SQLite reads on through a wrong offset or a circle of R-tree nodes, this engine refuses. A page below a root that has no cells is damage too:
  its rows would be missing without a word. So is a schema that names something twice (`Conn.is_new()`).
- **Rows from before `ADD COLUMN`** are shorter than their table: `Gen.default_value()` and `Conn.added_value()` say what they have for the rest. Whoever writes a row
  anew writes all columns, `DROP COLUMN` too: a record without any column counts as damaged.
- **Files of format 1 to 3** hold their `DESC` indexes in ascending order (`ascending()` in `src/sql/conn.blood`): whoever makes the key of an index asks for it.
- **How it was tested**: random statements, scripts and API calls in both programs with the same result asked for, and
  files that either program made, changed or was killed over, or wrote while calls of the system failed, read and checked by the other (`tools/sqlitefuzz.mjs`). In a
  binary for tests, unchanged pages may leave the cache at each other page that is asked for: whoever still used one is found.

## WebAssembly

WebAssembly 3.0 as V8 has it: an interpreter, and machine code for what runs often (references, SIMD with its relaxed instructions,
exceptions old and new, tail calls, threads, several memories, 64-bit addresses, garbage collection,
string builtins, promise integration). `sys` ids 300 to 339.

| File in `src` | Contents |
|---|---|
| `wasm_reader.blood`, `wasm_types.blood`, `wasm_module.blood` | The binary format, types and their order, all sections but the code |
| `wasm_ops.blood`, `wasm_compile.blood` | The interpreter's instructions; validates function bodies and translates them |
| `wasm_loop.blood`, `wasm_simd.blood` | The inner loop, and its vector instructions |
| `wasm_exec.blood`, `wasm_ext.blood` | Calls, traps, exceptions and imports; instructions that need the store or the garbage collector |
| `wasm_store.blood`, `wasm_link.blood`, `wasm_fiber.blood` | Memories, tables, globals and references; instances; suspended calls |
| `wasm_jit.blood`, `wasm_jit_state.blood`, `wasm_jit_emit.blood`, `wasm_jit_simd.blood`, `wasm_jit_run.blood` | Machine code: reading the interpreter's instructions, registers, instructions, vectors; when to compile, memory for code, going in and out |
| `wasm_string.blood`, `wasm_trace.blood`, `wasm_wasi.blood` | `wasm:js-string`, stack traces, system calls for WASI |
| `node_wasm.blood` | What `lib/internal/wasm.js` builds the `WebAssembly` object from |

- **Translation**: `new WebAssembly.Module()` validates everything; a function is translated at its
  first call. An instruction is one or more 64-bit words: the operation and three slots of the
  frame. `local.get` and constants emit nothing, the instruction that uses the value names the local
  or holds the constant. Comparisons join the branch after them.
- **Frames** lie on a stack of their own and overlap: the arguments a caller writes are the first
  locals of the function called. Calls inside WebAssembly do not nest on the native stack.
- **The inner loop** (`bode_wasm_exec`) is a C function called with address 1 and a length that covers
  the whole address space, so code, stack, tables and memories are one slice. The reason is that `std.ffi.Ptr` wants
  aligned addresses, which programs need not use, and checks each for null. Whatever it cannot do itself
  it returns as an event (`EV_*`, or a trap); `Vm.wasm_loop` acts on it and starts it again. An
  address from a program is always checked against the size of its memory first: nothing else would stop it.
- **Loops that never end.** A loop starts with `WO_LOOP`, which counts turns and looks at the deadline now and then. Machine code does so only
  if something could stop the program when it was made (a thread, the timeout of node:vm, a watchdog). When that comes to be later
  (`WasmStore.stoppable`), all of it is dropped and made again.
- **References** are 64-bit words, 0 for null, with a kind in the upper 16 bits. The garbage collector
  goes over the whole WebAssembly stack and takes every word with such bits for a reference. A number
  that looks like one only keeps an object longer: nothing is moved.
- **Memories** are ordinary buffers, without the guard pages V8 reserves; `memory.grow` moves them and detaches
  the old ArrayBuffer. A shared memory gets room for its maximum, or as much as there is, when it is first
  sent to a worker, and its length lies beside it for all threads to see. `memory.buffer` compares its length with that each time.
  A SharedArrayBuffer keeps the length that it was made with (`buffer_max`), also where machine code makes views of it (`jit_new_view`).
- **What JavaScript may hold.** Caught exceptions (`exnref`) get neither out of tables and globals nor into them. `sys.wasmRefusal` says in V8's words why a value does not fit a type.
- **ES modules** (`lib/internal/wasm_esm.js`): imports are resolved like those of a JavaScript module,
  exports are live, and `wasm:js-string` and imported string constants work as in Node.
- **Not the same as in Node**: the hash in `wasm://wasm/<hash>` of a stack trace; a memory has at most 65,535
  pages.
- **Tests**: `node tools/wasmtest.mjs` runs the specification's test suite, which its first lines say where to get. After a change of machine
  code run it with `BODE_JIT=always` and `BODE_JIT=always,count` too, and `node tools/wasmfuzz.mjs`.

### WebAssembly in machine code

On x86-64 with BMI2, LZCNT, POPCNT and SSE4.2, and unless `--jitless` is given, functions that are called often and loops that turn often are
compiled. One pass over the interpreter's instructions, whole functions at a time: a module is typed, so there is nothing to guess, and no versions as in the JIT for JavaScript.

- **Frames are the interpreter's**, and each slot has its place there (its *home*). Within a function values live in registers, constants and halves of
  comparisons are not materialised until needed, and `Wj` (`wasm_jit_state.blood`) knows which homes are up to date. So machine code can be left before any
  instruction: the exit (`WjExit`) lists which registers go to which homes.
- **Exits** (`XK_*`): the interpreter goes on (traps are never raised by machine code itself, the interpreter does the instruction again and finds the trap);
  one instruction is done by `wasm_ext` and machine code goes on; a function outside of machine code is called; a loop looks at the deadline.
- **Heat.** Three kinds of words in the interpreter's code count down, and hold an address once there is machine code: one in the header of a function, one after `WO_LOOP`,
  one before the place where a call returns to. So a loop that runs gets into machine code in the middle, and a return finds its way whoever is the caller.
- **Registers.** r15 `WasmStore.state` (`WS_*`), rbx the frame, r14 and r13 the address and length of the first memory; rax and xmm0 within an instruction; the others hold values. Nothing
  survives a call in a register. In loops the values used most stay in the same registers from round to round.
- **Memory accesses.** Every address is compared with the current length. A 32-bit address plus the offset is worked out in 64 bits, so it cannot wrap; 64-bit addresses are checked for that.
  `Wj.address` makes sure of the 32 bits itself and does not rely on the rest of the compiler. A check is left out only if the same slot was already checked in this stretch of code for as many bytes, or a constant address lies within the memory's minimum. No guard pages:
  they would take address space. Whatever may change a memory (calls, `memory.grow`) reloads r14 and r13.
- **Calls** of functions of the same module are machine calls through a table (`WasmModule.natives`), in which functions without machine code have `slow`. `call_indirect` compares
  the table's length, null, the type and the instance, and leaves for all that is not plain. Every function checks the end of the stack; `wasm_limit` ties that to the machine's stack too.
- **Entry and exit are a call and its return** as the processor sees them (`wasm_shared_code`). Otherwise it foretells all returns of the program wrongly up to there, which costs more than the call.
- **`wasm_quick`** is the short way from JavaScript to a compiled function whose parameters are plain numbers.
- **Memory for code** is a region of its own, up to 64 MB, writable or executable, never both. When it is full, all code is dropped (`wasm_drop_code`).
- **Structs and arrays.** `WasmStore.places` has the address, type and length for each object of the engine that is one, `WasmStore.rows` the supertypes of each type by depth.
  Fields, elements, lengths and casts to types of a module need no more than these.
- **What stays with `wasm_ext`**: making objects, atomic operations other than loads, bulk operations, exceptions, memories after the first, casts to abstract types, a few vector
  instructions.
- **For tests**: `BODE_JIT=always` compiles at the first call, `always,count` also leaves after a few instructions all the time, `always,small` has room for a few functions only, `BODE_JIT=log` tells what is compiled.
  `node tools/wasmfuzz.mjs` compares random modules in all of these and in Node; `--case SEED` makes a small one of what it found. `node tools/wasmdamage.mjs` does so with damaged modules of the suite,
  `node tools/wasmgcfuzz.mjs` with structs, arrays, casts and references that JavaScript holds and lets go, while the collector overwrites what it frees.
  Node runs with `--liftoff-only` there: V8's optimizing compiler joins equal calls, and its stack traces name the wrong one of them.

**`node:wasi`** (`lib/wasi.js`, `lib/internal/wasi.js`) has the system calls of preview 1 in JavaScript.
Error numbers and rights are those of uvwasi, with these differences on purpose:

- Every part of a path is looked at, so a symbolic link cannot lead out of a preopened directory. In
  Node a link to a directory can, and so can a last part that is opened without following links. A path is
  walked by descriptors: each directory is opened in the one before without following links, and the call itself
  takes the last directory and one name (`openat` and the like). So an open directory stays what it is when the program
  renames it and puts a link in its place, and nobody can put one there between the look and the call.
- Times of files are exact, and `poll_oneoff` answers for ordinary files, absolute times and files that are not open.

## Test runner, watch mode, coverage

- **Tests** (`lib/internal/test_runner/`). `test.js` has the tree of tests, `harness.js` the root test
  and its ties to the process, `runner.js` `run()` and `--test`: a process for each file, whose events
  arrive on standard output in V8's serialization format, mixed with what the file prints. The parent
  reports them in the order of the files. `reporters.js` turns the event stream into text.
- **Mocks**: `mock.js` for functions, `mock_timers.js` for timers and `Date`, `mock_module.js` for
  modules. `import` finds a mock through module hooks, which give it a URL of its own because a module
  cannot leave the cache; `require()` finds it in `Module._load`.
- **`--watch`** (`lib/internal/watch_mode/`) runs the program in a child, which reports the files it
  loads, or did not find, over the IPC channel (`report.js`, called by the module loaders).
- **`--run`** is `lib/internal/run_script.js`.
- **Coverage**. `sys.setCoverage(true)` makes the compiler put a `Count` instruction where V8 has a
  counter; code compiled without it has none, so it costs nothing when off. Only programs compiled
  after that are counted, not the library. `src/coverage.blood` keeps the slots, and
  `lib/internal/coverage.js` makes V8's reports of them, following the clean-up passes of V8's
  `coverage.cc`, and writes the files of `NODE_V8_COVERAGE`. `test_runner/coverage.js` merges these
  files and sums them up for the reporters.
  - To compare with Node, run a program in both with `NODE_V8_COVERAGE` and compare the ranges. Known
    differences: names V8 infers for functions in the arguments of a call; fields without a value have
    no initializer; and code after a `let` loop whose variable a closure may see gets its true count,
    where V8 has the number of iterations.

## Inspector

`node:inspector`, `--inspect`, `node inspect` and the profilers. There is no V8 behind it: the protocol's domains
are JavaScript in `lib/internal/inspector/`, on top of what the engine offers in `src/debug.blood` (debugger),
`src/profile.blood` (profiles) and `src/node_inspector.blood` (the functions for JavaScript).

- **Without a client nothing is slower.** The interpreter's loop has no check for the debugger. `exec_debug` in
  `src/debug.blood` is a second loop that looks at each instruction before it runs. What leads there is `Op.Trap`,
  which is put over an instruction of `vm.code`: at a breakpoint, or, for a step, where the frames on the stack go on.
  The compiler notes the places to stop at (`Compiler.stop_at`) and the variables of scopes beside the code of
  programs, as packed bytes (`Notes`), since hardly anybody ever asks; it adds no instructions.
- **Stops are where V8 has them**: statements, calls and returns. V8 gives the place of a statement to its first instruction that does something, and to read a
  variable in a register is nothing yet: `return a.x` stops at `x`, and `return b` behind `const b = f()` nowhere, as the value is there already. `src/debug_places.blood` works
  that out from the finished code (`Vm.exact_stops`) once a debugger asks for a function, and leaves out what cannot be reached; compiling knows nothing of it. An
  instruction that V8 does not have, or has in another order, needs a look there. `resolve` in `debugger.js` says to which place a breakpoint goes: V8 goes by the order of
  the code, not of the source. `tests/smoke/debug_places.js` compares both, and steps. What differs still: constructors that a class gets without having written one, and
  fields with constant values, have a stop in V8; one behind `try { return … } finally { … }` that is never reached has none; nor have several `X.prototype.y = …` in a row, which
  V8 makes one of; and a variable that a class within its function reads in its head counts as shared. A step into loses its way in V8 behind a return that `finally` holds
  up and behind `yield*`, so that it skips what follows; here it goes on. Functions of the library have some only when they are compiled after `--inspect` was seen: then a step
  into one that the program calls goes on in there, as in Node. A step never leads back out into the library's loader.
- **Exceptions**: whether one is caught is read off the handlers on the stack. Functions of the library that catch only to
  report what a program did not are listed as `reporters` by their modules, and do not count.
- **A pause** is a call of `hook()` in `debugger.js` by the engine. It tells the clients, then reads their sockets with
  `sys.poll()` (`agent.waitForClients`) until one lets the program go on. Clients of this process itself, a
  `Session`, have to do that before their `Debugger.paused` listener returns.
- **While the program runs**, sockets are read by the event loop, and by an alarm every 25 ms while a client from
  outside is there, so that `while (true);` can be paused.
- **`remote.js`** says what values look like: descriptions, previews and properties. It must not run code of the program.
  `throwOnSideEffect` is the engine's `debugPure`: assignments to objects that are older than the evaluation, and
  built-in functions that `pure.js` does not list, end it.
- **`server.js`** is the WebSocket endpoint. It listens on 127.0.0.1 unless told otherwise, and refuses a `Host` that is
  neither an address nor `localhost`, so that web pages cannot get in by rebinding a name. The path has a random id.
- **Workers** (`bridge.js`) have engines of their own, so each connection to one is a message port, handed over on the control
  channel. Workers of workers make themselves known to the main thread.
- **Profiles** are sampled where the collector may run (calls, backward jumps, new closures): its threshold is lowered
  while a profile is taken, so again there is no new check. The time of a native function is that of its caller.
  They come due at fixed times, one interval apart, and none is lost: what ran until somebody looked gets all that came due meanwhile, and so does what ran until the
  thread waits or collects. A thread has as many samples as it was busy for intervals, also if it waits thousands of times a second; a long wait has two.
  Machine code stays on, in the form that counts loops and calls, and takes a sample when it pauses (`jit_profile`).
  The engine names functions and scripts there (`profile_label`, `profile_file`), as V8 does in profiles and nowhere else: scripts as they were loaded, whatever a comment says.
- **With a debugger attached the JIT is off** (`jit_hold`): machine code knows neither `Op.Trap` nor `exec_debug`. It is
  on again after the last client left. `throwOnSideEffect` turns it off for the one evaluation.
- **`node inspect`** is `lib/internal/debugger/`, a client like any other.
- **Previews in the REPL** (`lib/internal/repl/preview.js`) use the same evaluation without side effects.

To compare with Node, run the same client, or a script with a `Session`, in both and compare the messages.
- **Names declared again**: `Runtime.evaluate` with `replMode` lets `let`, `const` and `class` replace what an earlier such evaluation declared (`Vm.redeclares`,
  `compile_eval.blood`). Functions ask for these names each time then, and machine code takes none of them for a constant.
- **What heap snapshots show of things outside of the heap** (`lib/internal/natives.js`): modules register a prototype and a function that describes an object of it, with
  the names that Node gives such nodes, the sizes and the edges: streams of zlib, threads, ports, scripts, realms. A snapshot asks only for objects that are alive. Objects that are
  C++ in Node but JavaScript here have no such node: they are shown as what they are.

Known differences: scripts of the library are bode's own; the engine's numbers in heap snapshots and
`Runtime.getHeapUsage` are its own as well; code cannot be changed while it runs (`Debugger.setScriptSource`) and frames
cannot be restarted. With `replMode`, `let`, `const` and `class` cannot be declared again. `/json/protocol` names commands,
their parameters and events, but describes no types.

## Native addons

Addons made for Node-API load unchanged, prebuilt ones from npm included. `process.dlopen` (`lib/internal/addons.js`)
ends in `sys.addonOpen` (`src/node_napi.blood`). Linux on x86-64 only, so far.

**How a C function reaches the Vm.** An addon expects the symbols `napi_*` in the process. Blood's linker does not show
a program's own functions to the libraries it loads, and a function exported to C could not get at the Vm anyway: no
pointer to it exists. So before the first addon, `src/napi_shim.blood` writes a small ELF library into a `memfd`, without
a compiler, and loads it with `RTLD_GLOBAL`. The conversation (`Vm.napi_run`) goes like this:

1. `enter(function, a, b, c, d)` switches to a stack that only addons use, and calls the C function there.
2. When that calls `napi_create_object`, the stub in the library saves the registers and switches back. To Blood it looks
   as if `enter` returned, with the number of the function wanted; the arguments are in a frame on the other stack.
3. Blood answers with everything it has (`Vm.napi_serve`), then `resume(frame, status)` lets the addon go on.
4. In the end `enter` or `resume` returns `NAPI_RETURNED`.

JavaScript that an addon calls may call an addon again: the inner call starts further down on the same stack. The code
of the library is all that depends on the processor (`Shim.x64`); the rest of the generator would do for arm64 too.

| File | Contents |
|---|---|
| `napi_table.blood` | Names and numbers of all functions, and what is checked before each one runs |
| `napi_state.blood` | Environments, handles, references, finalizers: the roots for the collector |
| `napi_values`, `napi_objects`, `napi_buffers` | The functions, checking in the order Node does |
| `napi_async.blood` | Asynchronous work, thread-safe functions, cleanup hooks: the main thread's side |
| `napi_process.blood` | What the process has once for all engines, who owns the rest, and the end of an engine |
| `napi_threads.blood` | What other threads may call. Exported to C, knows only blocks of C memory with a mutex. References counted there (WebRTC does it) are noted, and the engine takes the notes over before it looks at a count or collects |
| `uv_requests.blood` | Files and names of hosts through libuv: `uv_fs_open` and those others that published addons use, `uv_getaddrinfo`. Any thread may call them without a callback; with one the work goes to the pool through `uv_queue_work` |
| `napi_sys.blood` | The functions of libc used, reading and writing at addresses |

Rules:

- **Nothing an addon holds is an address of ours.** A `napi_value` is a place in the table of handles, a `napi_ref` a place
  with a generation. A wrong one gets `napi_invalid_arg`. (An address that should be the addon's own is believed.)
- **What addons read behind the API.** koffi looks into the `napi_callback_info` for V8's arguments, and finds the arguments of a call from the first one. So the
  information is a place in a block that can be read and leads to zeros (`napi_info`), and `napi_get_cb_info` puts all arguments side by side, whatever they
  are and however many were asked for (`napi_place`). Addons made with napi-rs 1 name their asynchronous work by the address of a text instead of a value, which V8 takes for a
  small integer (`Vm.napi_resource`).
- **Handles** of a closed scope stay readable until the next collection. Some addons return a value of a scope they
  closed; it works in V8, so it has to work here.
- **The bytes of a buffer never move while it lives**, as addons keep their addresses. A resizable buffer gets all its room
  before its address is given away. Memory of an addon becomes a buffer without a copy: a `Vec` whose three words are
  overwritten (`foreign_bytes`). Such a `Vec` must not be dropped. Whoever empties a slot of `vm.bufs` uses `drop_bytes`,
  which hands it to `forget_bytes`; `foreign_bytes_work` checks the layout at the start.
- **Finalizers** run from the event loop. Only those of addons with experimental features run right after a collection,
  where calls that touch the heap end the process, as in Node.
- **Empty buffers have an address.** ref-napi keeps the addresses of functions in buffers of length 0, so one over foreign memory counts as foreign without a single byte.
- **Loops of an addon's own** go on only within `uv_run()`, by `turn` in `lib/internal/addons.js`: idle and prepare handles, the wait, check handles, what is closed, and then
  timers, in libuv's order. With timers before the wait it would sleep for ever once the last one has run. A handle knows its loop (`own`), and what another
  thread sends to one of another loop waits there (`woken`). The end of a worker uses the same turns for the loop of the thread.
- **Threads.** The stubs look up the engine of their thread: on a thread that has none they answer `napi_generic_failure`. Work runs in
  the thread pool, in one queue with everything else; thread-safe functions wake the loop through an eventfd.
  Signals that hit a thread of an addon are passed on to the main one (`bode_forward`).

What does not work:

- libuv beyond handles of the kinds async, timer, idle, check, prepare, poll, signal and udp (`lib/internal/addons_udp.js`), loops of an addon's own and processes
  (`lib/internal/addons_loops.js`), `uv_queue_work`, threads, mutexes and the like, seven functions for files, names of hosts, and what it says of the system
  (`lib/internal/addons_uv.js`). Of 76 published addons with binaries for Linux, and some 80 packages built from source, that were looked at in December 2026 none needs anything else
  but isolated-vm: that one makes engines of its own with V8's `Isolate::Allocate`, runs modules in them, copies values between them and talks to V8's inspector, which bode has not
  to offer. Streams, pipes and the other functions for files are missing, and a process gets only descriptors that are open already. These functions exist, so that the
  addon loads, and end the process with a message when called. `uv_backend_fd` answers -1, as the loop has no descriptor to wait for.
- OpenSSL: Node gives its functions to addons, and bode has none. nodegit (some 110 of them, for libgit2 and libssh2), ursa-optional, x509, node-webcrypto-ossl and ssh2's
  optional addon want them, of which ssh2 does without. The headers are not in the packed folder, so most do not even compile there.
- In a loop of an addon's own, what the pool, files, UDP or signals have to tell comes in the loop of the thread, when `uv_run()` of the other has returned.
- External strings are copied, which the API allows and reports.

### Several engines

Addons run in several threads at the same time, as in Node. Who owns what C can point at, who frees it and when stands in the head of
`src/napi_process.blood`; whoever adds something that an addon keeps has to find its place in one of the lists there. In short:

- Each engine has a *state block* with its stacks and its isolate, and its thread has the address of that in a thread-local word, which the machine code
  of the shims reads. There is one copy of the shims, which nobody writes to once it is loaded. When the engine ends the word becomes 0, and calls answer with an error.
- What the process has once is behind one lock (`native_lock`): the shims, vtables, numbers of cppgc's types, and which module a library registered. That decides who may
  use an addon again as in Node: a library runs its constructors only when the system really loads it, so an addon that registers there and does not say that it knows about
  contexts is refused in a second engine with `ERR_DLOPEN_FAILED`, until the last engine that has it has ended.
- **The end of a worker** (`Vm.last_calls`, then `cleanup` in `lib/internal/addons.js`). It begins when the program has ended and all its functions of C have returned, also after
  `terminate()`. Work in the pool is waited for and its callbacks run, then cleanup hooks and finalizers, with a small event loop of its own (`turn`) that
  has nothing of the program in it. Then libraries are closed, and last the memory goes. A thread-safe function that a hook closes ends only after all hooks, as others may still
  call it, and the thread of an engine that loaded addons takes no other worker: what the addon keeps in thread-local variables has to be new in each, as in Node.
- A thread may be stopped while a function of C runs, which goes on until it returns. What the library notes down for it meanwhile must be complete, so these calls
  of JavaScript (`books` in `Vm.napi_host`) are not cut short by the stop.
- The C++ library of the system is loaded before the first addon. If it came with an addon it would be bound to it, and the addon never unloaded.

`tools/addontest.mjs` runs our own addons in `tests/addons` and compares with Node: one of them counts what it makes and frees in many workers that end in all possible ways.
`tools/threadstress.mjs` uses it, too. `leaks` makes and drops one thing after the other, of nearly 70 kinds, and looks whether the process grows; with names of kinds, as
`./bode tests/addons/leaks/test.js napi.wrap`, it says by how much. What is new in Node-API or V8's API gets a kind there.

`tools/build_addons.mjs` builds the addons of Node's tests with the system's compiler; `tools/nodetest.mjs js-native-api
node-api` does so by itself.

### The C++ API of V8

Addons written for `v8.h`, `node.h`, `node_buffer.h`, `node_object_wrap.h` or NAN load too, compiled against the headers of
Node 26 as they are. The first addon that imports a mangled name (`_ZN2v8…`, `_ZN4node…`) causes a second library to be made
in the same way as the one for Node-API, with a stub for each function that V8's and Node's public headers declare. The names
are in `tools/v8_symbols.txt`, of which `tools/gen_v8_symbols.mjs` makes `src/v8_table.blood`. A function that no module
has a match arm for (`V_NAME =>`) is there as well: it ends the process with its name. An addon with a
symbol that no library has loads as in Node, and ends the process if it calls it.

**The headers look into V8's heap themselves.** They compare a word with that of `undefined`, read an object's type in its
map, load internal fields and count handles up. So the layout that they expect is made, but only where they look:

- A **cell** is a block of C memory for a value that an addon holds: a word for the map, the embedder's words, internal
  fields, at the offsets of `v8-internal.h`. `Local<T>` is the address of a slot that holds the cell's address, or a small
  integer. A cell is made when a value gets a handle; the internal fields stay with the object while it lives. The table of
  cells knows the value of each, and only the table is believed.
- The **isolate** is a block whose words are the data of handle scopes, the embedder's slots and the roots (`undefined`,
  `null`, `true`, `false`, the empty string).
- **Handle scopes** are counted by the headers' own inline code; what is above the end of the innermost scope is dead.
- **Persistent handles** are slots of their own. A weak one gets its first callback right after a collection, its second
  one when the program is back in the event loop. `node::ObjectWrap` is inline code in the headers and needs nothing else.

**C++ conventions.** A `Local` comes back in a register, `Maybe<bool>` as two bytes in one; `std::shared_ptr`, `unique_ptr` and
`std::string` go by hidden reference, in the layout of libstdc++. Vtables are made for the objects that addons get from us, and
those that they pass (`ExternalStringResource`, `ArrayBuffer::Allocator`, `cppgc::Visitor`) are called by number of the entry.
Exceptions of C++ do not cross into Blood.

| File | Contents |
|---|---|
| `v8_shim.blood`, `v8_direct.blood` | The library, and the functions that are machine code in it: type checks, scopes, internal fields |
| `v8_state.blood` | The isolate, cells, handles, and what the collector does with them |
| `v8_values`, `v8_objects`, `v8_templates`, `v8_buffers` | Values, objects, templates with their callbacks, memory |
| `v8_runtime.blood` | Exceptions, stack traces, scripts, contexts |
| `v8_env.blood`, `v8_embed.blood` | `node::` functions; the part that is JavaScript is `lib/internal/addons_v8.js` |
| `v8_cppgc.blood` | V8's collector for objects of C++ |
| `v8_zlib.blood` | The C functions of zlib, which node exports |
| `v8_profile.blood` | `v8::CpuProfiler` and the sampling heap profiler, on top of `profile.blood` |

Rules:

- A native of these files gets its arguments as words. What it takes for a handle goes through `v8_value`, which checks it
  against the table.
- An exception of JavaScript waits in the innermost `TryCatch`, and is thrown when the callback returns to JavaScript.
- An interceptor (`SetHandler`) makes the object a proxy whose traps call the addon.
- A store of bytes that an addon holds (`BackingStore`) is a pin: the bytes stay where they are until both sides let go.
- **What profilers read without a call** (@datadog/pprof). The frame of AsyncLocalStorage lies in the isolate where V8 has it, and its entries in a table laid out like V8's hash
  maps, all in one chain, as our hashes are not V8's (`v8_show_frame`). It is made again each time that native code is entered, and only once an addon has asked for the frame.
- **Samples come with a signal.** While an addon takes a profile, the engine sends SIGPROF to its own thread for each sample, as V8's sampler does: such addons put a handler of
  theirs before ours and note down what they know at that moment. Ours only writes down the time, and `check_deadline` takes the sample. The event loop sends one when it has slept.
  pprof makes handles in its handler only where V8's block of 1022 has room, so it gets a scope of that size.
- **Samples of allocations live as long as what was allocated**, as in V8, whoever asked for them. One object or string stands for each sample (`Allocated` in `profile.blood`), and a
  collection that finds it dead drops the sample. Otherwise the samples of a program that is watched all day would never end, and tell nothing about what fills its memory. While
  the profile itself is made nothing is sampled. There may be a sample for each object of the program, so the engine makes the profile for an addon itself, as one block in
  the layout of `v8::AllocationProfile` (`v8_allocations`): only the names are values of the heap. A profile of time is made by JavaScript, and what that leaves behind is
  collected at once if it is much (`v8_profile_made`).
- A heap that is nearly full asks the function of `AddNearHeapLimitCallback()` for a higher limit before the program ends (`v8_near_limit`). What an addon says of its own memory
  (`AdjustAmountOfExternalAllocatedMemory`) brings the next collection nearer, as much as in V8: 64 MB are one.
- A context knows the functions of templates by a weak map. Many addons make a template for each call, and those must go.

`tools/addon_packages.mjs --bin ./bode` installs packages from npm that use this API or NAN, builds them with node-gyp run by
bode, and uses each one. It needs the network and a C++ compiler.

Not the same as in Node:

- There is one isolate for each thread with an engine. A context or an environment that an addon makes is another realm in the same heap. An addon that
  makes isolates of its own (`isolated-vm`) does not work.
- Missing: `v8::Module`, `ValueSerializer`, `SnapshotCreator`, streamed compilation, the nodes of a heap snapshot, and what
  V8's own inspector needs. `gen_v8_symbols.mjs --missing` lists them.
- V8's functions work only on the thread of their engine, with the exceptions that V8's documentation makes.
- zlib without its functions for files (`gz…`) and for parts of streams.

## node:ffi

`lib/ffi.js` has what is about names: signatures, the caches of a library, permissions, and what is checked before memory
is touched. `src/node_ffi.blood` does the calls, on the stack and through the library that native addons use (above).
Linux on x86-64 only.

**Calls.** A function of C is a native function object with its address, its types and the library in an `External`;
nothing runs in JavaScript between the caller and C. The arguments are converted as they are read, into a block on the
stack of the addons, and `ffi_call`, one routine for all signatures, loads the registers from it and copies the rest. The
copies of strings lie below that block. No code is made for a signature, so calls work where memory may not be
executable.

**Callbacks** need an address each, so there is a region with 65534 stubs of 16 bytes: each loads its number and jumps to
`ffi_callback`, which leaves to Blood like a call of `napi_*` does (`Vm.ffi_serve`). The region is written, then made
executable, and never both. A stub that was let go returns zero to C until it is used again, and the one that was let go
first is used first.

**Threads.** The last bytes of a region name the engine that it belongs to. A stub that is called on another thread ends the process with Node's text; one whose engine is
ending returns 0.

**What keeps what alive.** A function holds its library, a library holds its functions weakly. A callback holds its library
until it is unregistered; `unrefCallback` lets go of the JavaScript function only. A library nobody can reach is closed
by a FinalizationRegistry.

Different from Node: `getFunction()` never throws ERR_RX_MEMORY_NOT_SUPPORTED, as it needs no executable memory. The hints
for V8's compilers that its tests give (`%OptimizeFunctionOnNextCall(f)` in `eval`, with `--allow-natives-syntax`; `%CollectGarbage`, `%HaveSameMap` and `%DebugPrint` do what they say) are
accepted and do nothing.

## Single executable applications

A single executable application is a copy of bode with a program in it, as an ELF note named NODE_SEA_BLOB. Whether there
is one tells the "fuse", a text in the read-only data (`sea_fuse` in `src/node_ffi.blood`) whose last character is changed
from 0 to 1. Both are Node's conventions, so postject works on bode as it does on Node. An ordinary start looks at that one
byte and nothing else.

- `lib/internal/sea.js` reads the program. It takes the note from `/proc/self/exe` rather than from memory, and an asset
  only when it is asked for, so that start-up does not depend on their size. It also puts the options of the program
  before those of the command line, runs the main script, which can load built-in modules only
  (`restrict` in `lib/internal/modules/esm/loader.js` for `import`), and with `useVfs` mounts the assets as a file system.
- `lib/internal/sea_build.js` has `--experimental-sea-config`, which writes the note's content, and `--build-sea`, which
  writes an executable. `addNote` puts the note behind everything else, together with a longer copy of the table of
  segments, both in a segment of their own on pages of their own. Nothing that was in the file moves.
- The code cache of a CommonJS program is its byte code ("Code that is kept"); of a module it only says that this version of bode compiled this source. A syntax
  error is found when the program is built, and a cache that does not belong to the source gives Node's warning.
- Only ELF executables of 64 bits can be written: there is no bode for other systems yet.

## Startup snapshots

`--build-snapshot script` runs a script and writes the heap it leaves behind to a file; `--snapshot-blob file` goes on
with that heap in another process. `src/node_snapshot.blood` has the format, `lib/internal/snapshot.js` what happens
before and after.

- **What is written.** Everything the engine knows lives in tables of `Vm`, and one object names another by its index,
  not by an address. So a snapshot is those tables, one after the other (`bind.Pack`, derived), and reading it needs
  no relocation, no list of native functions and no replay of the script: closures, private fields, promises, symbols,
  modules and realms come back as they were. Data without a table of its own, such as the source of the library, is in
  the executable already and left out. A new field of `Vm` or `NodeState` that a running program can change has to be
  added to `pack_state` and `load_snapshot`.
- **What cannot be written** has state outside those tables: WebAssembly instances, native addons, callbacks of
  `node:ffi`, open databases, shared memory, unfinished hashes and compression streams. `snapshot_obstacle` finds them
  and the build ends with an error that names them, since a heap without them would fail later and in stranger ways.
  Workers are refused when they are created, as in Node.
- **Only for the same build.** The numbers of natives and opcodes differ between builds, so a snapshot carries a
  number of the binary (`build_number`): `tools/gen_image.mjs` makes it of every byte and leaves it in the image. It, the length and a checksum are compared before anything is
  read. The flags that change what the engine compiled or installed are compared, too. A snapshot is as trusted as the
  program that is started with it: the checksum finds damage, not malice.
- **What belongs to a process, not to the heap**: `process.argv`, `env`, `pid`, times, options, random numbers drawn
  ahead, signal handlers, NODE_DEBUG, what /etc/resolv.conf says. A module that keeps such a thing
  says in `internal/moment` how it is given up and found out again. That is the one place for it: snapshots use it, and so does the library's image. `forget` runs before writing, so that neither the arguments nor the values of the
  environment of the building process end in the file; `renew` runs in the new process.
- **Order of a build**: the script, its event loop, `beforeExit` and `exit`, the serialize callbacks, `forget`, a full
  collection, writing. Serialize callbacks see a loop that has ended, as in Node.
- **Order of a start**: the runtime starts with the library's image (below) and reads its options, because only they say whether there is a
  snapshot. Then the native half drops its `Vm`, reads the other one and calls `resume` in it. That costs one ordinary
  start more than needed, but keeps a single implementation of the options, NODE_OPTIONS and configuration files.
- **Code cache.** Functions of the library are compiled when first called. A snapshot has them all compiled, unless
  the configuration says `withoutCodeCache`.

## Code that is kept

`src/code_cache.blood` packs the compiled code of a script or module as bytes, and puts it into the tables of another process without parsing the text. The compile cache, `cachedData` of
`vm.Script`, `vm.compileFunction` and `vm.SourceTextModule`, and applications with a code cache use it. A program that loads many small files starts with 12 to 25 % less
CPU time, one large file loads in half of the time, and what then runs for long gains nothing (`tools/bench/programs.mjs`).

- **What is in it.** The functions that something had called when it was packed, with their instructions as the compiler made them (`compiled_op` takes back what the interpreter put there); the
  others with their description only. For these, the state of the compiler (names, scopes, parameters, places of the bodies; "Start-up" under "What makes it fast") follows as one block with names of
  its own. It stays packed (`LibraryUnit.saved`) until the first of these functions is called (`wake_saved`), which a program that does the same as the last time never does.
- **Numbers.** Atoms, functions, side tables and import cells are numbers in tables of the `Vm`; within packed code they are numbers of its own. `packed_op` and `Unpacker.op` translate. **A new instruction
  that names an atom has to be in `atoms_of` and `with_atoms`**, and one that names something else in `packed_op`; a new field of `FuncProto` or `FuncNode` that the compiler sets has to be written, too.
- **When it fits** (`code_fits`): the very same binary (`build_number`, as for snapshots: two builds of one commit differ, too), the same text and nothing damaged, by a sum of each. The options that change what is compiled are compared by `load_code`. Everything else
  is compiled as ever; under a debugger or coverage, too, as those look at all code.
- **It is not V8's format.** `bytenode`, which ships programs as the cached data of V8 without their text, writes into the head of such data at places that it knows, and so does not work: bode's needs the text,
  for functions that nobody had called yet and for `toString`.
- **It is as trusted as the program.** Whoever can write an entry can run code in the program that reads it, as in Node; the sums find damage, not malice. So the compile cache
  only takes files that belong to the user or to root and that nobody else may write, which is asked of the opened file, and writes them for the user alone, under another name first: processes and threads may
  read and write the same ones at the same time.
- **Tests**: `node tools/cachetest.mjs` (the same output with and without, damaged and exchanged entries, many at a time). `BODE_DEFER=again` packs and loads all code right after it was compiled, `always,again` also lets
  each function wait: the suites have to pass with both.

**The same text again, in one process** (`kept_code.blood`). `vm.compileFunction`, the CommonJS loader, `vm.Script`, `new Function` and indirect `eval` first look whether the same text was compiled in the
same way: name, parameters, offsets, realm, the place of the call, and what `import()` is resolved against, all compared as they are, not by a sum. If so, its outermost code runs again: new
functions and classes, but with inline caches and machine code that are warm. ajv's test suite loads 19,425 generated modules of which 4,285 are different. A template engine that makes a function of the same text
again pays for the search only. The table holds no text of its own and keeps nothing alive but what was of use since the last tidy collection. V8 goes further in three things, which are left as the
standard has them: there functions of equal texts share the objects of tagged templates, are said to come from where the first was made, and `import()` in them loads what the first one's module would.

## The library's image

Programs and worker threads do not load `lib/`: they start with an engine that has loaded it, from the executable. `src/library_image.blood` has the format, `src/image_tables.blood`
the tables (its head says how lists are shared), `lib/internal/image.js` the list of modules in it and what the first function does.

- **It is a block** with the tables of an engine, at an address that is the same in every process (`IMAGE_BASE`), since its
  lists name others by address. So nothing is relocated: large tables are mapped privately from the executable, and a page takes memory of its own
  only when it is written to. What each engine needs for itself is packed behind the block. All functions of the modules in it are compiled.
- **What is in it** is two lists in `image.js`. `modules` has what every program needs, and small modules that tools ask for (`os`, `assert`), so that these do not wake the others. `asleep` has what nearly every server or tool loads at once (`net`, `http`, `https`, `tls`,
  `crypto`, `zlib`, `child_process`, `vm`, `fetch` and others), whose loading was more than a third of the time to the first answer of a small server. Not in it: `http2`, `dgram`, `v8` and what few
  programs load. A new module there has to be looked through for what it asks for while it loads (below).
- **What sleeps** (`src/asleep.blood`) costs a program that does not use it next to nothing: nothing that the program can reach refers to it, so nobody writes to it, no engine copies its lists, and a
  collection takes all of it for marked without looking. Only the door knows it, an object that `sys.wakeImage` hands out when the first of these modules is asked for (`wake` in
  `lib/internal/bootstrap/realm.js`). From then on its objects are like all others. Which objects these are is found when the image is made, by marking without the door; what they refer to outside is a list of roots.
  Two rules follow. Nothing in Blood may know such an object by its number, except from a list that `collect_roots` marks: then it is awake, and so is what it knows. And a module of `modules` must not keep something of
  one in `asleep`: what it knows is awake in every program, and no image is written if that is the door itself.
- **What is told of**: a program is not to notice that a module is in the image. While one is made, the library's `require` notes in the order asked for what each module needs as it loads. In a process with the
  image the first `require` of a module tells of it and of these, in the order in which they would have been loaded: only then are they in `loaded` and in `process.moduleLoadList`, which is so the same as with
  `BODE_IMAGE=off` (`tests/smoke/image_modules.js`). All later calls find the module at once, as ever. What a module takes out of another while it loads, and a program may have
  changed by then (`buffer.kMaxLength`), it looks at again in `module.refresh`, which runs at that moment.
- **What is shut**: the places of the table of objects that have no object in the image get none later. A new object there would take a page of the file for itself, as the free places are spread among
  the library's objects; behind the table new ones lie close together.
- **What of it is never freed**: its strings, symbols, BigInts, programs of regular expressions and scripts, since that would give no memory back. So a thorough collection does not read the names in the code of the library.
- **Scripts of the runtime in it** keep their text there (`internal/stand_in`, by which modules of packages are made), and `vm.fused_first` says how many of the fused instructions are the image's: these stay a constant,
  and each engine has a list of its own for those that come after.
- **Fields.** A new field of `Vm` or of a table is either set in `Tables.engine` or named in the head of `image_tables.blood`; `tools/lint_src.mjs` demands it.
- **Making it**: `tools/build.sh` is `blood build` and then `tools/gen_image.mjs`, which bode runs itself. The binary writes the image itself (`BODE_IMAGE=write:FILE`): it loads the modules,
  lets them forget the process (`internal/moment`), and writes. The tool adds it to the binary as a section with a type of its own: nothing loads it but bode, `strip` keeps it, and no segment changes. A binary without
  one works the same and starts slower. The dictionaries of words get in the same way; a binary without those takes a run of one script for a word.
- **Order of a start**: map the image, make an engine of it, `renew` (options first, then `process`, then the others), and either run the program or
  `leaveImage` and start the slow way.
- **Tables that grow**: the system does not move a list that lies in two mappings, and `realloc` would copy it, so before the table of objects grows its pages
  of the file become ordinary memory (`own_pages`). With a limit on addresses or data (`memory_is_limited`) tables have little room.
- **When it is not used**: it is of another binary, library or layout (compared before anything else is read); options change what the library
  compiles or loads (`misfit`); `BODE_DEV_LIB`; no `/proc`; the address is taken. `BODE_IMAGE=off` does without,
  `need` ends the program if the image is not used, `check` compares the tables, those of each thread as well, with a sum of those that were written.
- **What must not be in it**: anything of the machine or the moment, as binaries are public. `node tools/imagetest.mjs` makes images in two different
  surroundings, by binaries in two places, which have to be the same byte for byte, and looks for values of the environment, paths and names. It holds no machine code
  and none of the words that machine code uses (`vm.jit.words`): those belong to one engine.
- **The fixed address and address randomisation.** The block is at the same address in every process, so whoever can make a program read a chosen
  address can read it, without first finding out where something is. What they get is in every copy of the binary anyway: tables of the library's
  code and texts. It is mapped read-only and without the right to execute, holds no address (of code, of the stack or of other memory: two images made in processes with
  different addresses are the same, which the test compares), and nothing that belongs to a program is ever written to it. The tables an engine writes to are
  private mappings elsewhere, at random addresses like the code, the stacks and other memory.
- **What modules ask for while they load** is noted when the image is made. An option among it becomes a part of the image: a program that gives it another
  value starts the slow way. A variable of the environment among it ends the build with an error. The exceptions are in `renewed` in `image.js`: what is
  asked for again in each process, by a step in `internal/moment` or before the program begins. Files, times and the path of the executable are not noted; the images from two
  surroundings show those, and the comparison of programs with and without the image does.
- **A module that decides something by an option while it loads** has decided it for every heap that goes on elsewhere, a user's snapshot included. So a check of
  security is made at each call (`guardedCall` in `lib/fs.js`), and defaults such as those of TLS are read again in `renew`. `tests/smoke/late_permission.js` and
  `late_options.js` start applications from snapshots with options that their snapshots were made without.
- **Switches for globals** (`--experimental-websocket`, `--webstorage` and others) are a table in `lib/internal/globals.js`. It is gone through when the library loads and again in `renew`,
  where it changes only what differs. A new switch belongs there and in `renewed`; `tools/imagetest.mjs` has a list of options that must not lead to the slow start.
- **What `--permission` checks has to be what is used.** The program can replace the methods of Buffer and `process.cwd()`, give a URL that is another one each time it is asked, and set every
  property of a server. So a path is taken from its argument once (`getValidatedPath`, `guardedCall`), bytes are read with the helpers of `lib/internal/fs_utils.js` and not with Buffer's methods, and
  `resolve` of `internal/process/permission` asks the system for the folder. What the library does later with a file, such as removing that of a local socket, it keeps in a WeakMap or a private field, never in a
  property. `tests/smoke/permission_ways.js` tries the ways around.
- **The search for a `package.json`** (`packageScope` in `lib/internal/resolve.js`) ends at the first folder that may not be read, and a package that is named and may not be read is an error, both as in Node:
  else its `type` would decide how a program runs, and errors would tell what is in it. `tests/smoke/permission_packages.js`.
- **A thread without `execArgv` and `env` of its own** gets the options that this process was started with (`forThreads`, put together in `lib/internal/startup.js` before the program runs), not what
  `process.execArgv`, `NODE_OPTIONS` or the configuration file say by then.
- **Files that the runtime reads for itself** go through `lib/internal/own_files.js`, for which `--permission` is not asked, as in Node: the system's certificates and the blob of
  `--snapshot-blob`. The name must never come from the program. So a place of certificates that the program itself put into `process.env` is read with a permission only (Node reads that of
  `SSL_CERT_FILE` without).
- **A program with more rights than whoever starts it** (a set-user-ID bit, capabilities of its file) takes no orders from their environment: a variable that says what is loaded, whom to trust or where to
  write is read with `safeEnv` of `lib/internal/safe_env.js`, which does not see it then, as in Node. `BODE_DEV_LIB` and `BODE_IMAGE` have no effect either.
- **Two ways past `--permission` stay, as Node has them.** An asynchronous write to a relative path is checked against the folder of the moment, but the system resolves it when a thread gets to it, so
  `process.chdir()` right after the call can lead it to a folder without permission. And with `--allow-worker` a program can start a worker with `execArgv: []`, which has no restrictions at all.

## ShadowRealm

`src/b_shadow.blood` has the proposal's three functions, in the bare engine always and in Node with
`--experimental-shadow-realm`. A ShadowRealm is an ordinary realm (`src/realm.blood`) whose object is a `RealmRef`;
the border is in `wrap_value`: primitives pass, a function is replaced by a native one that keeps the target in its
`data`, and anything else is a TypeError. Calls switch realms as all calls do, so the interpreter knows nothing of it.

- **Modules** belong to the realm: it has a module map of its own (`Realm.modules`), and its instance owns the
  records, so that they are collected with it.
- **The library** is there a second time. `TextEncoder` of the main realm would do in a ShadowRealm, but its
  `constructor` leads to the main realm's `Function`, and so out. `lib/internal/shadow_realm.js` therefore runs in
  every new realm, with a `sys` of that realm, and loads the library's modules there when a global is first used. The
  code is compiled once (`Vm.library_function`). Modules with the state of the process (timers, options, the event
  loop) are shared; their objects must not be handed out. Errors of the main realm are made anew, and the accessor
  `stack` and call sites belong to the realm, too.
- **Resolving** starts from the current directory, not from the calling file, and knows no hooks, built-in modules or
  CommonJS, as in Node.

## The JIT

Functions that are called often and loops that go round often are translated to x86-64 machine code; elsewhere, and where the
system refuses executable memory, there is only the interpreter. Files, all `src/jit_*.blood`:

| File | Contents |
|---|---|
| `jit_asm` | The encoder: instructions as methods, labels. It knows nothing of JavaScript. Its tests compare with what GNU as makes |
| `jit_layout` | Finds out at start-up where Blood puts the fields that machine code touches |
| `jit_state` | What is known while translating: slots, types, registers, facts, exits |
| `jit_exits` | The exits of machine code that exists, packed |
| `jit_pack`, `jit_notes` | What later pieces of code need, packed: ways nobody has taken yet, versions, functions that are part of others; how much memory all notes take, for the log |
| `jit_compile` | Walking the code, versions of it, where paths meet |
| `jit_ops`, `jit_alloc`, `jit_iter` | The instructions: arithmetic, properties, elements, calls; making objects, functions, scopes and arrays; iteration and handlers |
| `jit_table` | Properties of objects of many shapes, and keys that are worked out: one table that all code shares |
| `jit_maps`, `jit_text` | Map, Set, and comparisons of any values; parts, sums and order of strings |
| `jit_lists` | Arrays made of parts of others: spread, `slice`, `concat`, `Array.from`, the rest in a pattern |
| `jit_small` | Small natives: `at`, `unshift` of one, `typeof` of anything, `Math.sign`, `clz32`, `max` and `min` of up to three |
| `jit_math` | Calls of the functions of Math that are calculated in steps, and `**` |
| `jit_mark` | The collector's marking and sweeping |
| `jit_inline` | Small functions as a part of the code that calls them |
| `jit_gen` | Generators that loops go through, from the call to the end |
| `jit_views` | `keys()`, `values()` and `entries()` of arrays, sets and maps: making the iterator, and going through it without its `next` |
| `jit_proxy` | Proxies: calling the traps `get`, `has`, `set` and `apply`, going on with the target where there is none, `Reflect.set` |
| `jit_regexp` | Regular expressions, from the matcher's bytecode; its own memory, see below |
| `jit_rx_ahead` | What a pattern looks at before it tries anything: alternations by table, searches that pass over places, characters in a row |
| `jit_piece` | The short texts that searches cut out, for the two others below |
| `jit_rx` | `test`, `exec`, `match`, `search` and literals of regular expressions: entering that code directly, the result |
| `jit_found` | `replace` with a text, `split`, and `match` with a global RegExp: all matches first, then the result in one go |
| `jit_bytes` | Typed arrays and Buffers made anew, with bytes of their own or over a part of others; short ASCII texts from bytes and to bytes |
| `jit_big` | BigInts: operators, comparisons, `asIntN`, `asUintN`, literals; those of less than 64 bits in place, others by a call of `words_op` |
| `jit_unmade` | Objects that are taken apart where they are made, and so never are |
| `jit_dataview` | The methods of DataView that read and write a number, and its length, offset and buffer |
| `jit_check` | `BODE_JIT=check`: whether all is so that machine code believes; the exact meaning of each kind of fact |
| `jit_run` | When to compile, the code all functions share, memory, going in and out |

**Frames are the interpreter's.** Machine code works on `vm.stack` and `vm.frames` as they are, and can leave before any
instruction: it writes the values it has in registers to their places (their *homes*) and gives the number of a `JitExit`.
`jit_run` looks at its kind:

- `JX_STEP`: the interpreter does this one instruction (`exec_op`), then machine code goes on. This is how an instruction is supported that
  has no translation, and how everything is done that allocates much, throws or runs other code. Machine code itself never calls
  Blood, but for the functions of Math, which only calculate (`jit_math.blood`); of C it calls `malloc`, `realloc` and `free`.
- `JX_SIDE`: something is not as when this was compiled (`JR_*` says what). The interpreter goes on. When that has happened several times,
  the code from there on is compiled for the state the frame is in, and the exit is linked to it.
- `JX_PAUSE`: see below.
- `JX_WAY`: a branch or a fallback that nobody has taken yet (next paragraph).

**Code that is only made when it is needed** (`Jc.lazy`). Most exits are never taken, and used to be more than half of all machine code. An exit is therefore only a jump
to `lazy_way` in the shared code, and a note in `vm.jit.exits` of what it has to write home, packed to about 20 bytes (`jit_exits.blood`). The first time it is taken, `jit_write_exit` writes its code and
turns the jump there. In the same way the code of a branch, or of the way of an instruction (see "Ways"), is made when it is first taken (`jit_go_way`): `JitState.ways`
keeps the state it begins with, so the code is as good as if it had been made with the rest. Most of a function is never run, and most of a function that became a part of another one even less so: for these, see "Calls without a call". A
return to a function that the interpreter had called goes to `home`, which needs no step either. All of this writes into code that exists, and so needs its second
address (see "Memory"); without one everything is made at once, as before.

**Notes are packed** (`jit_pack.blood`). A large program has several times as much of them as machine code: for TypeScript on a large project 367 MB beside 53 MB. So what a piece leaves for those that may
follow is written as bytes when it is done (`jit_end`), about 90 for a way, and only what the next piece needs is unpacked: its way (`WayTable.read`), the functions around that one (`jit_open_body`,
which stay unpacked until there is a piece for another function, `jit_turn_of`), and of a version what it expects, when a path comes to its instruction (`JitFun.open`). Code that translates only ever sees the unpacked form; `Jc.bodies` has all functions of the
code, `Jc.opened` those that are unpacked. Do not keep places in one of the packed lists beyond a piece, except for the number of a way.

**When the memory for code is full** everything is dropped and made anew as it is needed. If that happens again soon, the program needs more code at a time than there is room for, and `jit_shrink` makes
it smaller by a step each time: less of other functions gets into one, and it takes more calls until a function grows. When filling it takes its time, that goes back by a step.

**Older forms of a function are not worth collecting one by one.** At the peak of terser's test suite, with its sandbox, 60.5 MB of code were there in 105,398 pieces, and only 0.8 MB of them (1,495 pieces) could
be reached from no present form of a function; without the sandbox 0.9 of 26.3 MB. What takes the room is paths of the forms that run: 200 of 1,215 functions had 47.9 MB.

**Versions.** A path is compiled with what is known on it: types and places of all slots, and facts (`CA_*`) such as "local 3 has
shape 41" or "its elements are at r9, r10 of them". Types that are not known are guessed from the values the frame holds at that
moment, and checked. Where paths meet, `goto` takes a version whose expectations can be met, or makes another one, up to a
limit; the last one expects nothing. Paths that begin after a step of the interpreter in the middle of an instruction's fast way (`other_way`) meet at the next
instruction (`seams`), for otherwise each would get the rest of the function for itself. So the first round of a loop ends in a second version, for which the checks made in the first one still
hold, and that is the loop that runs. Such paths can take up all versions of a loop, as each knows something else; four more are therefore kept for paths that did not
begin like that (`LATE_VERSIONS`).

*What is not compared there must depend on the place in the code alone.* `fit` compares slots, facts and how many handlers are open, and `conform` brings them into the form that the version
expects. Nobody asks about anything else, so it has to be the same on all paths to an instruction: how many scopes the function has made, where the slots of its callers are, and since 0.0.3
whether it is in a scope of its own (`Level.scoped`). Until then that depended on the path: a block that made a scope on one of two ways left its number in a word for good, the other way joined the code
behind it, and that code read a word that nobody had written for it. It gave wrong numbers, and crashed where the scope in the word was a smaller one. Whoever adds to `Level` or `Jc`, or
a word in `vm.jit.words` that is read by a later instruction than the one that writes it, either has it compared or gives it up before paths can meet, and adds it to `jit_verify`.
In January 2027 the words that machine code writes were gone through for this, with all that read them:

- Compared: `WORDS_RAW` (the slot is `AT_RAW` in the version too) and `WORDS_BESIDE` (`CA_BESIDE` and `CA_AWAY`, with the number of the pair). By the place alone: `WORDS_SCOPES`.
- Written and read by one instruction, with no other JavaScript between: `WORDS_KEY`, `VALUE`, `SPARE`, `VIEW`, `VIEW_OF`, `BOX`; `LENGTH` and `ELEMENT`, whose address stands for a value until the same instruction has copied it;
  `TARGET` and `THIS`, which the call of a constructor reads before anything else runs; `ARROW`, in the code that enters a function.
- `WORDS_GETTER`: each look that gives 0 writes it, and only the way for that 0 reads it (`WAY_GETTER`), in the same instruction. Jumps from before the look go to another way (`slow`), which does not read it.
- `WORDS_HANDS`: it stays, and not every call writes it. Who reads it compares it with the place that the caller goes on at, so an old one says something true: there is an `await` at that place. It is
  cleared when code goes.
- The rest is the same for all code, whichever path it is on: limits, tables, lists of free places, what the jobs know of the loop, and caches that are asked with a key.
  Of these only the purpose was looked at, not each place that reads them.

A place within a loop, such as the end of an `if`, is reached by each version of the loop with what that one knows. It may therefore have two versions more than the loop has
(`versions_around`), on usual ways: with a fixed number, the versions of the loop that were made first took all of them, and the loop that runs kept everything in memory from there on. Where
the elements of a typed array are is dear to find out, so a version that has forgotten it costs more to go to (`fit`). The same goes for what the present round of the loop began with
(`Level.round`, `Jc.of_round`), such as the shape of `this`: all paths through the round knew it once, and a version without it would ask again in every round. The second one is for paths that have lost it. Each function has 32 such versions in all (`EXTRA_VERSIONS`): one with 60 branches in
loops three deep took more than twice the time to compile without that limit, and was 10 to 15 % faster once it was compiled. `BODE_JIT=extras:N` sets another one.

**Loops entered from the interpreter** (`jit_begin_loop`). The interpreter keeps all numbers as doubles. Variables that a loop assigns and that are integers when its machine code is made for it are
converted at the entry, as at the beginning of a function, unless a check of this kind has failed at that place before. Otherwise they would stay doubles until each got a new value.

**Numbers of objects** (`CA_NUM`, and `CA_DBL` in a register for doubles). A number is stored as a double, so `state.bits |= A; if (state.bits & B)` would turn it into an integer and back each
time. Machine code that has read or written an integer property keeps it in a register as long as nobody can have changed it: a store to the same place of
any other object ends that (it may be the same object), and so does whatever goes through shared code or a call. A loop begins without
any, but what its body leaves in registers is there for the next round (`goto`), so `this.sum += x` goes through memory only in the first one. Where paths meet, two such numbers never
share a register (`part_held`), as they may differ on another path. Every store into a
property has to go through `store_prop` or `store_heap`, which see to it. A store to one property number says nothing about the others, as two objects never share a place, so
only what is known of the same number ends.
Variables of scopes have the same two facts, `CA_VAR_NUM` and `CA_VAR_DBL` (`store_var`): one scope may be known by several names, so a store ends what is known of all variables with that number.
A small function that is made part of its caller names its scopes from there, by levels of calls (`Jc.scope_id`). If its closure was made in a scope of the caller (`CA_FROM`: just made there, or
compared before the call, `jit_find_scope`), both use the caller's name, so `const add = (x) => { sum += x; }` in a loop keeps `sum` in a register over all rounds. That look is only made in loops, and
only for functions that read or write such variables (`JitFun.vars`). A sum of 32 bits that goes into a variable is compared there, once, so that the next round finds an integer of 32 bits.

**Objects in properties** (`CA_HAS`). `this._writableState` is read again in each function that a chunk goes through. That property number `v` of an object is the object with
identity `is` stays known like an integer does, and what is known of that object (its shape, its integers) holds for the property without another look. Where paths meet, such names are lost last.

**Registers.** r15 the address of `vm.jit.words`, r14 the first local, r13 the data of `vm.objs`, r12 the frame; rax, rcx, rdx, xmm0 and
xmm1 within an instruction; the others hold values. Numbers are kept as integers as long as they are known to be exact (up to
2^52, checked to 32 bits where paths meet, for locals of a loop that get what `>>>` gives to 32 bits without a sign) and not -0, otherwise as doubles. An integer that has to make room for another value goes
to memory as it is (`AT_RAW`): each of the first 96 slots has a word of its own for that in `vm.jit.words`. In its home it would have to be a double, and in a loop that sums up each round
would wait until that is written, read and turned back. Instructions of integers read such a word where it is, without a register for it. A slot that comes back to a register keeps in mind that its
word is good (`Slot.filed`), so that a value is written once, however often it has to go.
Where versions begin none of this counts, as other paths may not have written the word.
Such a word means something only to the piece of code that runs: whatever calls writes all values home first, and exits do so on their way out.
No slot is ever in the word of another one, not even a copy of a local in the local's: that was tried and gained nothing that could be measured, but every place where one of
the two changes or goes had to know of it, and two did not. `one_word` ends the program if machine code is
to be made with a word that does not exist, as it would write over something else.
Those slots, and values that change their slot, use an idle floating point register (`AT_ASIDE`). For the first ones that is no better: a kernel like that of Keccak takes a quarter
longer with these registers first than with words in memory.

**Variables of loops.** Behind `i < n` with two integers, `i + 1` fits 32 bits without a test (`Slot.room`, set by `Jc.compared`). Where the paths of an `if` in the loop meet, the first one says whether that is still known; others that do not know it make sure. A result that goes to a local
at once is calculated in the register that this local has (`Jc.takes_over`): the old value is gone from there on, and the local counts as undefined until it is assigned, within one
instruction. The compiler of bytecode writes `i++` as `++i` where nobody wants the value (`compile_unused`), or a copy would hold on to the register. Where a version begins, numbers in registers that a loop
around it assigns count as not at home (`Jc.leave_homes`), even if they are: the first round comes with what was read there, and all later ones would write it home only to go on the same way.
The jump back to a loop that begins with a test does the test itself (`Jc.turned`): its code is written again if nothing in it depends on where it lies, and then a round has one jump less. Only short rounds are ended like that.
Processors take one or two jumps in a cycle, so that decides about loops of a few instructions.

**Which register is given up** when all are in use: the one whose value costs least to have again (`Jc.take`), and among equals the one that is read last (`last_wanted`). `JitFun.reads` says
of each instruction which local it reads and where the path goes on; the next 100 are looked at, on into the caller where the function is a part of one. After three conditions
nobody knows what comes, and then it is the register that was used longest ago. SHA-1 takes about a tenth less this way.

**Upper halves.** The upper half of a register with an integer means nothing unless its slot says that the register counts as a whole: `AT_REG` says so, `AT_HALF` says that the value is the lower
half with its sign. Results of 32 bits are left as halves, since most of them only go into the next instruction of 32 bits, and to extend each took a sixth of all instructions of a hash
function. An address made of a half would be one outside of the array, so there is one way only from half to whole: `Jc.load`, through which every `Jc.reg` goes, extends the register in place, for all slots that
share it. Who reads just 32 bits asks `Jc.low` or `Jc.int32` instead, and must not use the result for addresses, comparisons or arithmetic of 64 bits, for calls, or for what others read later. A new place that
matches on `at` either names `AT_HALF` or treats it as a value that is not in a register yet. Facts and versions only have whole registers: that a sum
of 32 bits goes round a loop as a half was tried and gained nothing in 16 positions of the code, where one position alone had shown half the time. The words
of `AT_RAW` follow the same rule by their type: of a value of up to 31 bits the lower half counts alone (`Slot.is_wide`). A value of 31 bits always fits 32 bits with its sign; a result that can be 2^31
has 32 of them (`up_to`). The assembler
looks at this too: it knows which registers hold halves (`Asm.halves`), and one that is used as a whole or in an address makes the code unfit (`Asm.misused`), whether that path is ever
taken or not. Such code never runs: the instruction stays with the interpreter, and with `BODE_JIT=check` the program ends and says where. In checked code every half also gets rubbish above it where it
is made. That alone would not do: an index with rubbish is above every length, so that the program leaves machine code, is right, and only slow.
Where paths meet, a slot that has the same value as a local below it on every path (`this`, which is also the variable that a method was called on) still says so (`Slot.from`, `Expected.k`). So
the two share a register, and what is known of the one is known of the other.

**Properties.** An instruction that has met few shapes checks for each. After that it asks `vm.jit.places` (jit_table.blood) by shape and name: the object's own
property, a prototype's, none, a getter or setter, the length of a typed array, or the shape that adding it leads to. The interpreter does what is not there and enters it.
A getter or setter that the table tells is called by the code itself (`call_getter`); a setter only if the next instruction drops the value of the assignment, as what the
call gives would stand in its place. Where a program wants the value, as in `return o[k] = v` and `a.x = b.y = v`, and `v` is a constant or a variable that no other function sees, the compiler
therefore lets the assignment be followed by `Pop` and `v` once more (`Compiler.asks_again`).
It is a cache of 4,096 places without chains, and of 16,384 from when entries have pushed each other out that often (`jit_more_places`): compilers need more than ten
thousand, and other programs do not pay for them. An entry may also lie one place further on: two with the same place
would throw each other out again and again. Of those there, one of other objects goes first: `o instanceof C` asks
for two names of `C` in turn, and with neighbouring places these threw each other out for every second class, by the number of its shape. Strings, numbers and boolean values are looked for in their prototypes. What `jit_shared_search` finds as a property of the object itself is entered by the machine code
(`jit_shared_enter`), but not in the place of what only the interpreter finds. Entries about prototypes hold for one `vm.epoch`, and `jit_outdate` empties the table. The keys of
dictionaries are looked through (`jit_shared_search`), and those of the prototypes above, as long as these are ordinary objects; no entry is needed for that. Symbols and numbers are names there too. A key that was put together from text is looked up among the atoms (`jit_shared_find`); all texts that
are no atom share one name, `NAME_NOWHERE`, since no object can have such a property. Assignments behind the end of an array or into a hole go this way as well. The text of an index of up to eight digits is that number here, for arrays also if it is an atom.

**Whole texts as keys** (`found[text]`). To find the atom of a text all of it is hashed, which for one that is long costs more than everything else. `Vm.long_names` has the last eight strings of 48 units
or more that were keys, with their atoms, until the next collection, as numbers of strings then come back; the length is kept beside them, since what machine code still writes on has another one each time. An equal text in another string is
hashed once more.

**Getters of the library that are answered without a call** are `buffer`, `byteLength`, `byteOffset` and `length` of typed arrays, those of DataViews, `byteLength` of an ArrayBuffer and `size` of a Map or Set; each such way
compares the kind of the object it reads from, and that object has to be `this`: where another one can be (`Reflect.get` with a receiver, `super`, a proxy without a trap), the one that the table of places answers,
the length of a typed array, is left to its getter (`not_typed_length`).

**Numbers added to plain objects** (`o[7] = v`) go through the table like names. Their place among the values is that of the moment they came; who lists the keys puts them first.
A string that says a number has the flag `JsStr.number`, so that `o['7']` in machine code does not take it for a name.

**The day of a date.** `getFullYear`, `getHours` and their kind, local and UTC, ask for the same day again and again. `Vm.day_words` keeps what there is of the last one: from when to when it is, its midnight, and its date.
Machine code compares the time with these two and reads the rest, or divides what is left since midnight. A day on which clocks are set counts as two. A change of `TZ` empties the words; in other threads
only the native functions use those of local time, as the main thread may change the zone at any moment.

**Deep equality** of plain data (`sys.samePlain`) is one native function: primitive values, dense arrays, and ordinary objects of one shape with enumerable values under texts. No code of the program can
run then, so nobody sees the order. At the first of anything else it gives up, and `lib/internal/comparisons.js` begins anew.

**Short ways and hooks.** Each short way for a method of the library relies on hooks that a program may change: the iterator of a prototype, `next`, `Symbol.species`, `Symbol.toPrimitive`, own properties, a
subclass. `tests/smoke/changed_hooks.js` has a table of uses and changes all of these for each, before and after the code is warm. A new short way belongs into its table.

**Keys that are worked out.** `o[k]` and `k in o` share one search (`find_key`, `look_for_key`). It gives the place of a value, or 0 with the getter that it met in `WORDS_GETTER`: `o[k]` calls that from
machine code as `o.name` does, and `k in o` knows that there is something. 0 without a getter is for the interpreter: setters alone, proxies and exotic objects in the chain.

**Many computed names.** Objects that count names or gather them get these in another order each time, and each order has shapes of its own: the table forgets one before
it is met again. Once `o[k] = v` has missed often on objects with 12 or more properties since the last collection (`jit_may_spread`), these become dictionaries, to which machine
code adds without help (`jit_shared_add`) unless a list has to grow. Rows of a table with the same columns keep their shapes. V8 does it with each such object from the same size on. It made
ajv's compiler about a quarter faster, and its whole test suite takes half the time. `for…in` over a dictionary asks for each name whether it is still there, in machine code too.

**Arrays filled by index.** `list[i] = x` for one element more than there are asks a lot: whether the array may grow, whether its length may change, whether a prototype has elements, whether there is
room. The shared code answers all of it for each element (`jit_shared_key`). Where a place adds elements, the code for it asks once (`jit_append_at`, the fact `CA_GROWS`), and after that only
whether the index is the number of elements and whether there is room, until something is called. `push` of one value goes the same way (`Jc.append_counted`): the count is in a register from one `push` to the next, and `CA_GROWS` says that the array was asked already. `Jc.count` takes all registers for it before the way out is made: what the way out notes about registers must still be so when it is taken.

**Names that come and go** on a prototype (`is_restless`), such as `currentTest` on the contexts of mocha: each time one is taken away machine code that knows of it is outdated.
After a few times it is looked up through the prototypes each time instead, and nobody relies on it.

**Setters** written in JavaScript that the interpreter meets as a statement run in the same loop as it (`op_set_prop`), so recursion through them takes no native stack.
Assignments to global variables, those that scripts share and those that are properties of the global object, are in machine code too (`jit_set_global`).

**Taking back a property** (`undo_shape`): `ShapeInfo.from` tells from which shape one was made, so an object whose last property is deleted has its earlier
shape again. Without that each `delete` would make a dictionary. The same goes, in objects of up to
`PROPS_FEW` properties, for one in the middle (`shape_without`): the object then takes the shape of what is left, in its order. Both only for names that were
deleted just before (`goes_often`).
Hot code does the first of these itself, for objects of any shape (`jit_delete`, shared code from `jit_shared_take`): the last property of an ordinary object that nobody
watches, with a plain key that is in `vm.jit.undone`. For all else it leaves to the interpreter, with nothing done, and the first `delete` of a name is always such a case, since
only the interpreter notes names. Afterwards nothing is known of the shape of any object: it may be the same one by another name.
A `delete` of a name that the object has not got goes to the interpreter: 52 ns, Node 8 to 33. In machine code it took 8, but no program got faster (tsc, webpack, babel and eslint stayed within 0.5 %, which is what
two copies of one binary differ by), and a `delete` that does something took 6 % longer. So that was dropped (2027-01-01).
An object that stays a dictionary after a `delete` is slow when names come and go: taking one away and putting it back takes about 170 ns, Node 49. Nobody in our set does that in numbers: counted in nine command
line programs and nine servers, at most 1.1 % of all accesses are to such objects (one object for each request of `stock`, with six accesses), and only the list of connections of the HTTP client gets the same name back.

**Another prototype** (`change_proto`) means another shape, for which all steps from the start have to be taken again. `Shapes.moves` remembers those taken lately, as servers do this
for each request.

**Sealed and frozen** objects (`shape_fixed`) take the shape that has all steps from the start with the changed flags, and `Shapes.moves` remembers that too: a constructor may end with
`Object.seal(this)`, as those of terser do. Private names are properties here, but not for JavaScript: whatever goes over all properties of an object has to leave them as they are
(eslint writes private fields of frozen objects). Natives that make the same object again and again take its shape at once: `new_known`, `new_bound`.

**Classes made anew** by a factory or a mixin have one code, but each has a prototype, and so shapes, of its own. Once `CLASSES_MANY` of them were met (`jit_made_anew`), the machine code
for `new` takes prototype and shape when it runs, from `Shapes.recent` (`make_any`), and a place that makes objects of any class asks for its code then too (`make_from`).
`Object.create` of a prototype that is not known to be the same each time does the same (`make_like`): that it was this one the last time does not count; if nobody has asked for that shape yet, the object has none at first, as one made by the interpreter.

**Calls** from machine code to machine code do not go through `exec`: `Frame.ret` is the address to go back to. They use the machine's `call` and `ret`, so that the processor
foresees where a return goes; a return whose address is not on the machine's stack (`far`) jumps. The code of a function starts with what makes its
frame (`jit_arrive`), as everything about the function is known there.

What a call costs in a large program is waiting for memory, not work: the closure, its place in the table of functions, and the target of one jump that all calls share are each somewhere else, and
rarely in the processor's caches. So code that calls a function it knows goes straight to the *door* of its code (`jit_door`), and the check before that needs no memory
either. Of most functions there is only ever one closure (`FuncProto.closures`, `jit_is_only`), and the number of that one says all: no other object gets it while there is code that
compares it, even when the closure is dead (`note_called`, `Heap.buried`). From that check on the closure is a constant, and with it the scopes around it and what never changes there, so that
functions called from there are known too. As soon as a second closure is made, new code compares the function as before. When a function gets other code or loses it, a jump is written over its
door; a function without code has a door that leads to the interpreter. A door belongs to one realm, as code does: contexts that ran the same script share its functions, and a caller of one context must
not get into code of another one, which has that one's prototypes in it. So each realm has doors of its own.
The same goes for exits: once there is code for where one leads, it goes there at once, also when it has frames to make on the way (`jit_write_exit`). So do returns to functions whose frames were made late. Looking the target up in `links` means to wait for memory too, and is left to those whose code cannot be written over.

The interpreter honours `Frame.ret`
as well when it does the `Return`. `jit_through` calls the native functions that machine code is left for. The other way round, `invoke` enters machine code directly (`jit_call_in`) when a
native function calls one that has it: `forEach`, `sort` and listeners. Function.prototype.call and apply, Reflect.apply and spread calls move their
operands down and become the plain call, so that there is only one state to go back to. Getters, setters and `super()` are calls as well.
A constructor that is the base of many classes, as mixins and schema libraries have it, meets objects with another first shape for each of them. Its class fields go by way of the table of
places then (`jit_define_field`, `jit_enter_field`), under names of their own (`NAME_FIELD`): a field is defined and not assigned, so setters and constants of prototypes do not count, and a
private one can only be added, as the second time is an error. Only the table is asked; what has no shared shape, a dictionary for one, is for the interpreter. `super(...args)` and
`new f(...args)` in such a constructor stop comparing after three lengths of the list, and `jit_new_any` asks each time what the class is and copies as many elements as there are.

`Object.prototype.toString.call(x)` is a constant where all that decides it can be relied on (`jit_tag_of`): the kind and class of `x`, or the tag that a prototype has. That is a text pinned as methods
are (`jit_pin`), or the getter of typed arrays, for which the kind of the array is compared as well. Own tags and getters of programs are asked each time.

Reflect.construct, which classes compiled by Babel call for `super(...)`, becomes what `super(...list)` is (`Vm.unwrap_construct`, `jit_reflect_construct`): machine code pushes the function,
new.target and the list once more (`Jc.extra`, `Jc.under`) and takes the old operands away when nothing can begin the instruction again.

**Calls without a call** (`jit_inline.blood`). When the function that a call will find is known, its instructions are translated in place of the call, constructors
included. Its values get the slots they would have after a real call, and no frame is made. Only who looks from outside could miss one, so the frames are made on
the way out (`write_builds`), before an exit gives its number: traces, `arguments`, the debugger and the interpreter find what they always do. A function that
turns out to need its frame each time is made again without this.

What would be in the frame has another place until then. A scope that such a function makes, for variables that its closures keep, is named by a word for each depth of calls (`WORDS_SCOPES`,
`Jc.set_scope`): all that could collect garbage or run other machine code makes the frames first. Handlers of `try` are noted with the depth they belong to (`Try.level`). Where either changes, the
frames to be made are other ones from there on (`renew_build`). Back in the scope of its closure the function gives up the word, so that a path that never wrote it can join there. Loops are not done like this, but a function that has one only on some ways can be a part of others until it gets there.

How much one piece of code may have of other functions is limited twice. Usually functions of up to 15 instructions, five calls deep and 900 instructions in all; more would cost programs that run a lot of code for a short time, as
compilers do, up to a fifth of their time, for what is a part of ten callers is made ten times. Whoever makes a call only because of these limits counts it (`jit_count_growth`), and after `GROW_CALLS` of them, 300,000, the function *grows*: it is
made again, with the limits `GROWN_*`. A chunk that goes through a stream takes ten functions, which are one piece then. `BODE_JIT=grow:N` changes the number, `log` tells who grew, and with `always` 20 calls are enough.
Each function counts for itself (`JitState.growers`). When 64 counts served all of them, a program with thousands of functions had any of them grow, which took 6 % of the time of a large run of tsc.
A step between the two, with 130 instructions after some thousand calls, was tried: to make functions anew is so expensive that tsc took 18 % more time with a step after 10,000 calls, and 4 % more after 30,000. A function
grows at most twice and never goes back, but when the memory for code is full again and again (`jit_shrink`): then all begin small and need twice as many calls.

What such a piece is made of decides how fast it is, more than anything within it, so these rules guard the room (counted in instructions that are translated, `GROWN_ALL`):

- *Large and seldom called* (`jit_seldom`): more than `LARGE_OPS` instructions, no machine code of its own and none in sight. It stays a call, for otherwise the ways of errors use up the room.
  If it turns out to be called often after all, the function may grow a second time.
- *Found unfit* (`JitFun.fits`): needing its frame at the first try may only mean that little was known then. The verdict is looked at again, twice at most, when a function grows.
- *Once more within itself*: streams that are piped into each other call the same functions for the next one, from within those for the first. So what has grown may have one more of a
  function inside the first, 24 calls deep. Not more: what calls itself would fill the room.
- *Notes for each place* (`JitState.inner`): that an instruction has met several shapes or functions is noted for the function, and once more for where it is a part of what has grown. In
  a pipeline each place meets only one, though the function as such meets many.
- *Paths meet again after a call* only if they parted in the function that was called, or in one that it called (`Level.alone`). What comes back there a second time without that is the next round
  of a loop, and to unite it with the first costs all that is only known within a version: SHA-256, with ten small functions in each round, took a quarter longer.
- *Two versions where paths meet* (`NESTED_VERSIONS`), not three, within a function that is a part of another one, as long as one of them will do. Each version has its own copy of whatever
  is called after it, so the copies are the product of all versions on the way: in `pipeline`, `onwrite` was in one piece nine times, for two streams.
- *A budget for the whole function* too (`GROWN_WHOLE`, `JitFun.spent`): what goes on after an exit is a piece of its own, with room of its own. A large `switch` that is left in dozens of ways
  would have dozens of large pieces; when the budget is spent each gets the usual room only.
- *A wrong guess* leads out of the piece at the same place each time, and what follows there is made of calls. A piece that goes on after such an exit counts (`jit_count_mend`); when it has
  run three times as often as a function has to be called to grow (`MEND_PATIENCE`: before that, compiling again costs more than the exits do), the function starts over and does not guess there again. Each time takes twice as many exits, up to `MENDS` times, and half as often for calls that were
  refused. `log` tells which were, and why.

Branches within a function that is a part of another one are put off too. `Later.inner` leads to the levels of calls that the way is in (`JitState.inners`, `outers`), and the state of the
functions in the piece stays with its owner (`JitFun.bodies`), so that the way's code joins the versions that exist. Three things differ from a way in the function itself. The frames to be made are
known by their place in `JitState.builds`, since labels end with the piece (`Build.kept`). Scope and `this` are read from the live closure, as what was noted when compiling may be gone. And no
function can be left out of the piece any more, so `Level.sure` is off. A jump that is known to be taken always the same way does not end in a stub that is left at once: `JitState.went` has the
jumps that were taken at least once, and in what has grown those are followed first (`jit_is_used`).
`BODE_JIT=late:0` puts nothing off within other functions, `late:1` only in what has grown.

**Looking later** (`Jc.unknown`). A piece that is made at a call or a loop knows the values that are there, and nothing about those that are still to come, such as what a call gives. An instruction
that gets one of these ends the path with a way of its own kind (`WAY_LOOK`): when it is taken the values are there, and the code goes on with the same instruction, all registers and all that is
known. What was seen is kept for each instruction (`JitState.looks`), so that pieces made later need not stop there (`jit_recall`); the collector takes dead examples out. The versions of a loop
that led to such a place only know the loop up to there and are *partial*: later pieces do not go on in them, but make a version that has all of it. So `const a = f(); for (…) a[i]` has the whole
loop in registers from the second round on. A piece makes three versions of a loop at most, each knowing a bit more, and goes on in the best of them (`ROUNDS`); the version that keeps everything in memory is
only made once a loop has no room for more and for a path that fits none of its versions, as whoever gets into that one stays there.

What was seen is an example, and most examples are new objects that get more fields soon: a constructor that calls something before its last field is made again when the example has all of them. So the
shape of that moment is kept with it (`Look`), and what a piece knew of the shape of `this` or of a local that it has filled stays a guess after a call (`CA_WAS`, `Jc.flush`). Such a guess is compared like any
other. It is nothing that the versions of a loop have to agree on. If the called function gives the object more fields, the guess is wrong, and the shape that was met is kept for the next time.

This is what keeps the stops short: machine code takes some 40 ns a byte to make, in small pieces as in large ones, and a server's functions grew into pieces of 60 to 190 KB of which a twentieth ran.

A line more or less in one function can move all this. When a program gets slower for no reason to be seen, `BODE_JIT=log` says which exits are taken all the time, and `BODE_JIT=ops`
prints for each instruction where its code is, of which function it is and how many facts there were, for a profiler that wants to tell by source line.

**Methods that stay.** Code that calls a method of a prototype would have to compare its value each time. Instead it *pins* the property (`jit_pin`): the flag `F_PINNED` makes
every store go through `replace_prop_at`, which reshapes the prototype and so advances `vm.epoch`, and the code only looks at the epoch. A property that was changed once is `F_LOOSE` and never pinned
again. So a value may be stored in place only where `flags & F_STORE == F_WRITABLE`, in machine code too.
To pin a property gives the prototype another shape, so that stores by the old one find out. Whoever only reads from an object that is known to be a certain one may go by the epoch (`jit_need_look`);
whoever writes compares the shape. A way that is made while its frame waits, and pins something whose shape that frame has looked at already, is made again without that fact (`jit_lost_shapes`).
A way that found nothing between an object and its method, such as `Symbol.toPrimitive` before the object's own `toString`, has to look at the epoch as well: the object's
shape says nothing about its prototypes. And a pin on a getter is one on that getter: another one may take its place, which is why its value is compared or pinned, too.
Built-in getters that have no machine code of their own (`flags` of regular expressions, `description` of symbols, `buffer` of a memory, `__proto__`) are called each time, as built-in methods are (`jit_get_out`):
what they gave before is never kept, and they look at the receiver themselves. Only which function that is rests on a pin. The getter that `caller` and `arguments` of functions share is for the interpreter, as it cannot tell which is asked for.
A known difference: **`f.arguments` of a sloppy function that is running**, read by another function. V8 shows all arguments and the parameters as they are now. Here arguments beyond the parameters
can be missing, and a parameter that was given another value has sometimes that and, once the function is hot, mostly the one that was passed: machine code does not write a local home that nobody reads later. To repair it, `jit_scan`
would have to count parameters as read to the end in functions that somebody asked, but also in each copy of them in the code of callers, and frames that are at work at the first question have to be told apart
by the code that they are in. `arguments` inside of the function itself is right in all cases.
`tools/worldfuzz.mjs` changes such things in the middle of expressions.

**Numbers as texts.** `shortest` finds the digits of a number with three multiplications by 128 bits of a power of ten (Schubfach), `scaled` those that `toFixed`, `toPrecision` and
`toExponential` ask for with one, and `nearest` the number that digits mean, also with one or two. Where 128 bits cannot tell, `scaled` and `nearest` give nothing, and all digits are worked out
(`exact_decimal`, `parse_f64` of Blood's library): that is rare, except for what is asked for with more than 18 digits. Machine code has the same way in assembler for numbers with a fraction from
10^-6 to 2^53 (`jit_shared_fraction`), where the powers of ten are exact: for templates, `+` with a string, `String(x)` and `x.toString()`. Those texts are remembered until the next collection like
those of integers. `x.toFixed(2)`, with any constant from 1 to 15, is an exact product by a power of ten there (`jit_shared_fixed`), as long as it has 17 digits at most. The other way, `Number(text)`, `+text`, `parseFloat` and `parseInt` read digits with a point in machine code, up to 19 characters (`jit_shared_number`,
which ends as `nearest` does). `tools/mathfuzz.mjs` compares all of it with Node, also at texts that lie just between two numbers.

**Four parts and more are put together at once.** `a${x}b${y}` and `'a' + x + 'b' + y` were a string for each `+`, of which only the last is wanted. From four parts on (`PARTS_LEAST` in compiler.blood) each value
becomes a text where its turn is (`TextOf`, or `ToPart` for a sum, whose objects are asked in another way), all stay on the stack, and `JoinParts` makes one string of them. A sum is a row of texts only from
its first operand that is surely a text on (`1 + 2 + 'a'`): what is before that is one part. Where it is added to a variable that grows (`out += …`), which has its own ways, it stays as it was. In machine code the numbers of the
strings go to the native stack (`jit_shared_join_parts`): 33 to 511 units are copied into one new string, longer ones are joined in pairs as ever, since they become links or go on in a buffer (but if the first text ends its buffer and all others fit, as where Pug makes a page, they are written behind it at once: `jit_parts_behind` looks at everything before it writes, as an interpreter that began again would find something behind the text, and copy all of it each time), and those of up
to 32, which are often keys, are remembered by the numbers of up to six parts, as joins of two are. What a template takes is often not known when its code is made (a field of an object that was made just before
it): then the code asks for texts, numbers and words itself, and only objects go another way (`WAY_METHOD`). It was taken for an object before, and each number went to the interpreter, for good.

**Templates.** EJS, and what lodash and underscore compile, read each name inside of `with`. `DynProbe` asks the table of places for the name in the object of the scope and, where it is there, for
`Symbol.unscopables` (`jit_probe`); what reads the value comes next in the program and is done at the same time. Before that, where one shape of object came by, code looks only whether it is that shape (`jit_dyn_probe`),
which takes half the time and leaves what is known of the object to what follows; after two exits, and for dictionaries, it is the table. That has a price: where six shapes take turns, or a
dictionary comes after objects of other shapes, a loop takes a third to a half longer than with the table alone (about as long as in Node), since the code for the first shapes is still asked first. Where the object has no such name, undefined stays a constant on the stack, so the
instructions for the other ways to the variable are no more than these ways. Proxies, getters, objects that hide names and the variables of `eval` are for the interpreter, and so is an assignment to a
name that the object has. Such templates begin their sums with an empty text and put empty ones in between: `'' + x` and `x + ''` of a text are that text (`jit_known_join`), which counts as one that
others have, so nothing is appended to it in place. The lower or upper case of up to 32 units is remembered like joins until the next collection (`jit_shared_case`): names of headers are written with
capitals and looked up without, and the one string for that also remembers its name. And the locals of a function begin as undefined 32 bytes at a time (`clear_slots`), as functions that a tool put
together of many have a hundred of them and more: React's server spent 9 % of a page on that.

**Names of the library.** `Math`, `Map` or `Array` are found on the global object, which cannot be reshaped for them: names of programs come and go there. Those of its properties that are not enumerable
and hold an object are pinned as they are met (`jit_fix_global`), and are constants from then on; whoever replaces or removes a pinned property of an object that no code watches advances `vm.epoch`
(`Vm.outdate`), as does a script that declares a `let` of such a name. The methods on them that the library keeps are pinned already, and `prototype` of a built-in class never changes, so `Math.floor` or
`new Map` compare nothing at all (`jit_is_fixed`).

**Names in brackets.** For the compiler, `o['name']` is `o.name` (`Compiler.node`), while messages and positions still see what was written. A name or symbol in a variable that is read from a number, a text or a
boolean value is looked for in the prototype when the code is made, as with a point (`jit_get_of_plain`). A character behind the end of a text is undefined as long as the prototypes of texts have no numbers for names
(`jit_unit_or`), and `x == 'text'` is only true for that text or an object, if the text is no number. Modules that hand on what others export are objects with hundreds of getters, which have no shape: their getters are called
from the entry of their own table (`jit_get_placed`).
Where values of all kinds take turns, the code asks for the kind first and has a way for each (`jit_get_named`). `list[-1]` is a name too, not a place: the texts "-1" to "-8" are there from the start (`NEGATIVES`),
so that machine code finds or misses them as other names, and `text[-1]` is as undefined as what lies behind the end.

**Callbacks of built-ins** (`stand_in.blood`). `forEach`, `map`, `filter`, `some`, `every`, `reduce`, `find`, `sort` and the like are native. A program that calls one often gets
a function in JavaScript for it, if the array and the callback leave nothing to tell the two apart, and then callback and loop are one piece of code. Traces show the native function. The same goes for `forEach` of maps and sets and for `Array.from` with a function.
In a round of such a loop as little as possible may be asked anew. That the list is an array and the callback this closure holds until somebody assigns to the variable, so versions of the code inside a
loop keep it (`Jc.lasts`), and a path that knows it does not go to one that has forgotten it (`fit`). `reduce` without a value to begin with has a function of its own, `fold`: in one function for both,
what is known of the first value (nothing) made each `a + b` in the callback a way that needs a frame, and such callbacks do not become a part of the loop. The callback may be bound, in which case its target counts, or
native, if it only makes a value of what it is given (`map(Number)`, `filter(Boolean)`; `only_makes` has the list): `Vm.stand_callback`. Traces show such a native function, but no other that the stand-in calls.
Typed arrays and Buffers have functions of their own for that: an element that is gone, as a callback cut the buffer, is `undefined` there and not left out,
`map` and `filter` ask for the class of their result as the native ones do (`TypedRoom`), and `sort` halves the array as `sort_half` does, in a loop. Whoever calls them has made sure that `length` is the library's (`has_typed_length`)
and that there are elements; all else, as the errors for what is out of bounds, is left to the native ones. BigInts and `Float16Array` go the same way, but machine code does not hold their elements.

`[].map.call(list, f)` is taken as `list.map(f)`: `call` goes away first, in the interpreter (`unwrap_call`, only where `may_stand` says that it can help) as in machine code (`jit_stand_in` with `through`). In the same way
`list.push.apply(list, other)` is `list.push(...other)` (`jit_push_by`).

**Lists that change places**, as `from` and `to` in a merge sort. A round of a loop ends with what the next one may believe (`Jc.drop_all_but_places`). With more lists than registers the number of elements of one may
have left its register, and then no end of the round fitted its beginning: the loop got no machine code at all ("could not, 14"), and a merge sort over a `Float64Array` took 1,920 ns an element instead of 92. Now that number is
loaded again, or stays known where it is in memory.
What `sort` with a function takes hangs on the list that it met first, probably as that decides which paths of the merge are made first. That was so before and still is: in random order, one list of 1,000 numbers
takes 55 ns an element and another one 180. So a single list proves nothing, only the mean of many does. Means of 200 lists in random order, half of them sorted downwards, each in a process of its own (Node: 40 lists):

| ns an element | before | now | Node |
|---|---|---|---|
| 30 numbers | 30 | 29 | |
| 100 numbers | 49 | 66 | 48 |
| 1,000 numbers | 91 | 104 | 91 |
| 300 objects by a property | 124 | 93 | 68 |
| 1,000 objects by a property | 122 | 113 | |

Four rows of an earlier table looked as if it took twice as long, and are such draws: `i * 37 % 101` sorted upwards (100 numbers 39 → 84, 1,000 numbers 82 → 163), and one random list sorted downwards (100 numbers 41 → 82, 1,000 numbers
63 → 167). Lists that are sorted, backwards or in runs take what they took.
*Tried and left:* more versions of such loops, one for each way that the lists are known, brought the mean of 22 lists from 124 ns to 94, but cost tsc 0.2 to 0.8 % and babel 0.4 % of their time; only for loops of up to 45 instructions, babel still
0.3 %. Real programs sort little with a function: css.mjs 10,308 elements in a second, babel 3,082, webpack 918, tsc 48. Even 104 ns more for each is 0.1 % in the first and less in all others.

**JSON.stringify of a text** (`jit_shared_quote`). Programs write keys and single values that way more often than objects: `accounts` of tools/bench/apps does it five times for each answer. Up to `TEXT_MOST` units in which nothing has to be escaped
are looked through four at a time and copied between two quotes, 17 ns instead of 79 for a word (Node 28). Anything to escape, halves of pairs and whole pairs too, is left to the native.

**Short lists joined** (`jit_join`). `join` of up to 32 texts, numbers, undefined and null values, with a text of up to `TEXT_MOST` units, is a piece of code that all share: once through the list for the strings and their lengths,
then the memory, then the copies. It changes nothing before it is sure, so whatever else is in the list, or a missing piece of memory, leaves all to the native. An array that is being joined already is
empty for `join`; `WORDS_JOINING` says whether there is any, as the `toString` of an element may ask for it.

**Searches in lists** (`jit_search`). `indexOf`, `lastIndexOf` and `includes` share two pieces of code (`jit_shared_search_list`), one for each direction, for all kinds of values:
objects, symbols and numbers are the same if their bits are, 0 is also found as -0, and texts are compared where neither is one of a kind. Holes and NaN are for the natives. An index to begin at may be given if it is not negative.

`sort` and `toSorted` share their text there (`SORT_SRC`).

`replace` and `replaceAll` of a string with a function go the same way. A native function finds all matches before the first call and says where they are (`parts_to_put`; up to 127
places machine code finds itself, `jit_shared_parts`), or that something is not as it was made, in which case the native `replace` does it all. The rest is a loop that joins the pieces, of which the callback becomes a part, for patterns with up to three groups and no names.

**Names in `with`** (`jit_dyn.blood`), which templates are made of. `DynProbe` asks one object whether it has the name. That is told by its shape, as long as `vm.epoch` stays, and so is where the value lies;
where it has not, nothing is left of the question but the look at the shape. Objects that are something special, those with `Symbol.unscopables` and dictionaries are for the interpreter (scope_dynamic.blood).

**Proxies** (`jit_proxy.blood`). An access to a proxy with a trap `get`, `has` or `set` becomes a call of a small stand-in (`trapGet` and others), which calls the trap and then runs the instruction
`Trapped`. That looks whether the target contradicts what the trap said; it cannot if no property of it has to stay, which `ShapeInfo.fixed` tells. Both are calls like any other and mostly become a
part of the caller. Traces and profiles leave these stand-ins out, and so does `f.caller`. Each access compares the shape of the handler, which with `vm.epoch` tells whether there is a trap and where; a
handler with a getter for it, or one that is something special itself, is for the interpreter. Without a trap the instruction goes on with the target, for data properties only, as getters see the proxy.
An assignment does so only if the handler has neither `getOwnPropertyDescriptor` nor `defineProperty`, which it would call. `Reflect.set(target, key, value, proxy)`, which most `set` traps end with, is
`target[key] = value` under the same condition. `new Proxy` is made in place for targets that are no functions. All else is done by `proxy.blood`: what it knows about traps has to hold in both.
Where proxies and other objects come by at one place, the way for what the table of places does not know looks whether this is a proxy (`jit_leave_proxy`) and goes to a path made for it. Only programs
that have met proxies in machine code have that in their ways: a function whose ways are older is made again (`jit_met_proxy`). A call of a proxy with a trap `apply` becomes a call of that trap, with a
list of the arguments that is made in place, and without one a call of what it stands for (`jit_call_proxy`; `unwrap_call` in the interpreter). `new` on a proxy is for `proxy.blood`.

**Several realms** (contexts of `vm`, ShadowRealms). Shortcuts rest on what was found out about the built-in objects of one realm: that `RegExp.prototype` is as it was made, where
`then` lies, which array a match becomes. `vm.stands` has the stand-ins of each realm. The rest is `RealmSeen`: `switch_seen` puts it away when another realm goes to work and brings back that
of the new one, with the words of `vm.jit.words` that machine code looks at (`REALM_WORDS`). A new word of that sort belongs into that list, or a context believes what is so in another one;
`tests/smoke/contexts_apart.js` looks for that. A new list with an entry for each realm also has to grow in `new_realm` and where a snapshot is read (`node_snapshot.blood`).
Contexts that ran the same script share its functions, and machine code has objects of one realm in it: each realm has code of its own for them (`JitState.realms`, a `RealmCode` each). Machine
code finds the table of functions through the Vm at each call, so the one of the realm at work is in `JitState.table`, and `jit_switch` puts another one there when another realm goes to work. That
is all it does, since programs call back and forth between contexts: `fun_of`, `doors` and `warmth` stay where they are. What was learned about a function (`grown`, `mended` and others) holds for all
realms, and `funs`, exits and ways are lists that all share, so that a collection, a dropped prototype or a changed shape has one place to look at. Only the tables are apart: `jit_outdate`
(a debugger, a profile, a time limit, code that got too much) empties that of the realm at work and lets go of all others, `jit_forget_protos` takes functions that are gone out of all, and `jit_forget_realm` gives that of a context
back, whose code counts as dead from then on. All contexts share one area for code; when it is full, all is dropped, as ever. Images, snapshots and copies of workers begin without any table, so whoever
reads one sets `vm.realm` without `jit_switch`. A context has no table before it has run some 300 calls (`warmth`), as most never do; the pages of a table that nobody writes to take no memory.
Test runners that make a context for each file of tests, as jest does, run the same modules in all. `tools/bench/contexts.mjs` measures one context after the other, contexts that take turns, many
that stay, and what a call into another one costs.

**Calls of other natives** leave machine code by code that all share (`vm.jit.native`), which puts away what the call needs and where to go on (`WORDS_AFTER`), and tell the rest in the number of the
exit (`JIT_CALL`). `jit_through` is the loop that such calls run in: native, back into machine code, next native, with nothing between them that one of them does not need. The table of exits is not asked,
except with `BODE_JIT=check`, which compares both. `calls_only` tells which natives may be called so: not those that make a call of another function. Machine code is left with calls open that never return,
so nothing on this way may be a `ret` whose `call` the processor does not remember: it foresees the wrong place then, for all returns above it too. That code is reached by a jump therefore, and
`jit_epilogue` goes back by a jump. (C cannot be handed the Vm, so that machine code cannot call a native itself.) A call takes some 45 ns, so what programs ask most is done in place: see `jit_native`.
What is done in place depends on what the operands are, and a function may be compiled before it has seen them (a branch not taken yet, an empty array). Then the call waits for the next time
(`c.unknown()`) instead of leaving for good: `done_in_place` tells for which natives that is worth it.

**Ways.** `other_way` gives a label for the rare case of an instruction: the code there is written after the path itself, and does the instruction (`Way.how`: by the
interpreter, as a call of the getter that the table told, or by the shared code for keys), and then goes on with what follows. A *side exit* leaves for good and is compiled anew;
a way comes back. Use it where both cases will go on happening. An instruction whose operands nobody knows anything about is a side exit twice, then takes them
for the type they most likely have (`presume`), with a way for others. **What the interpreter may replace on the stack has to be in `stack_effect` as taken and put**, or
the code after the way believes what it knew before.
A function has room for 60 pieces behind side exits, large ones for some more. One that is a part of many others would use that up for all of them, so that a piece which begins in a frame that was
made late serves all (`JitFun.onward`): it knows the frame, whose values are all in their places, and nothing of the function that this one was a part of. Nor does a function whose
room is used up lose its own returns, where what it called got its frame late: they have one piece for each place as well. Where there is no piece, the
interpreter goes on, and looks at the next four backward jumps whether there is code for them (`JitState.left`). It makes none there: when that is done is up to `jit_loop`.
An exit without a piece that goes on being taken says that the function meets something else now than what its pieces were made for. After `RENEW_AFTER` times the function starts over (`jit_renew`) with all
that was noted of it, up to `RENEWS` times, each after twice as many. (In a server for GraphQL such exits were only reached after some ten thousand requests.)
Code goes on growing in a server whose few central functions see all that it has, as the executor of graphql sees each field of each type: after 20,000 requests nearly half of its 7.5 MB are pieces behind side exits and a third are ways, most of them in ten functions. That is no
fault of one place, making it costs 5 µs of each request and less from then on, and the limits above end it.
`BODE_JIT=sides:N` and `renew:N` set other numbers of pieces and exits: `node tools/jitfuzz.mjs --jit sides:2,renew:2` has functions start over all the time.

Both `other_way` and `side` note where every value is at that moment. Registers for the instruction (`take`, `reg`, `object_at`) are therefore asked for before them: a
register that is written between the label and the jump to it may be one that the noted state still counts on.
Only usual ways get small functions as a part of the code (`Jc.rare`), as there is a limit to that. A loop that begins anew on an unusual way counts as a
usual one while there is room: who gets there stays until the loop ends.

**Constants of modules.** What a program or a module of `lib/` declares at its top with `const`, and functions there that nobody assigns to (`Compiler.is_fixed`: a program is
looked through for that, for `lib/` the lint sees to it), are read by `GetEnvConst`. The functions of a module are made once, in the one scope that has no other around it, so their
machine code is made for that scope: it compares the scope's number where it begins (`jit_find_root`, the fact `CA_ROOT`), and has the values of these bindings as constants, so
flags are numbers in the code and functions of the module are called without a look at which they are. A function that turns up in a second outermost scope starts over and
does without (`vm.jit.roams`). The scope is `watched`, so its number cannot come to mean another one while `vm.epoch` stays. Whoever changes a variable from outside, as a debugger does,
calls `jit_outdate`.

Where the closure that runs is known by its number, which is so for most methods and functions that were taken into the code of a caller, all scopes around it are known, not just
the outermost one (`jit_closed_over`): constants of a factory or a class are constants in the code then, and so are the names of private members.

What an ES module imports is a variable of another module, found when the modules are linked (`ImportCell`). The scope of that is `watched` too, so machine code reads the
variable at its place, or has the value as a constant where nothing gives the name another one (`ImportCell.fixed`: `const`, and what `Compiler.is_unassigned` says of functions,
classes and `let`). A member of a namespace object that is known is the same variable (`jit_get_member`). `tools/modulefuzz.mjs` looks after both.

**A difference on purpose: circles that failed after an `await`.** `a.mjs` is `import './b.mjs'; await 0; throw new Error('of a')`, and `b.mjs` is `import './a.mjs'`. After
`import('./a.mjs')` was rejected, `import('./b.mjs')` is rejected with the same error in bode and fulfilled in Node 26, whose V8 only looks at `b`, which had come to its end. The standard
has `Evaluate` go on with `module.[[CycleRoot]]`, that is `a`, and give its error; test262 asks for that in
`language/expressions/dynamic-import/import-fulfilled-member-of-errored-cycle.js`, which Node does not pass. Without the `await` both reject. `tools/modulefuzz.mjs` makes no modules that fail
so.

**A difference on purpose: an exported `const` that is assigned too early.** `x = 1`, or a pattern with `x` in it, before `export const x = 0` has run is a `ReferenceError` in bode, as the standard has it
(`SetMutableBinding` looks first whether the binding has a value), and in Node 26 the `TypeError` that comes after the declaration. `x += 1`, `x++` and reads are a `ReferenceError` in both, and so is `x = 1` where the module
does not export `x`. `tools/modulefuzz.mjs` reads a `const` before it assigns to it.

**A difference on purpose: `eval` with two faults.** Where the text both declares a name that clashes with a lexical one of the block around it and has a syntax error, as in
`{ function f() {} eval('function f() {}\nwith 0 {}'); }`, both programs throw a `SyntaxError`. V8 sees the clash while it parses and names whichever fault comes first in the text; bode parses all of it first, as the
standard has it (`PerformEval`, and then `EvalDeclarationInstantiation`), and names the syntax error.

**Values in objects** take 8 bytes (`Cell`, value.blood). A number is the bits of its double; anything else has `CELL_TAGS` and its tag in the upper half and its payload in the lower one, where a double
could only be NaN. Integers are doubles too. A second form for them, and loading an element as an integer when the last one was, were tried: they save conversions, but where a list
holds integers and other numbers, each load has a branch that the CPU cannot foresee (a product of matrices took three times as long). A slot of the translator whose value is still in an object is `AT_CELL`, and `AT_PACK` with its
bits in a floating point register; `store_cell` writes one, `unpack_value` and `pack_value` turn one into 16 bytes and back.

**One NaN.** Other bits of a NaN would be a reference in a cell. What comes from memory that a program can write bytes to, or from another language, goes through `double_of` or `single_of` in Blood
(typed arrays, `DataView`, messages, addons, `node:ffi`, WebAssembly) and through `Jc.one_nan` in machine code. A new source of doubles has to do the same: without it a program can make up references.
So the bytes of a NaN that a program writes into a buffer and reads as something else can differ from Node's, where they depend on how the NaN was made: `undefined` as a number has a sign there, `0 / 0` in a
constant has none, `5 % 0` has one again. The standard leaves them open; `tools/apifuzz.mjs` finds it now and then.

**Values on the stack** are 16 bytes and often written in two halves. A load of all 16 right after that waits until both have left the store buffer, so a value that was probably just made is
fetched in halves (`box_halves`).

**`arguments`** is made in machine code for up to five of them, or as many as there were (`jit_arguments`); the shape depends on their number. `super.x` starts
at the home object of the running function (`jit_super_base`). `f.apply(x, list)` and `f(...list)` copy any number of arguments up to `SPREAD_MOST`.

**Room for properties.** A constructor learns how many properties its objects end up with (`FuncProto.fields`), and the next ones get room for all at once. Literals of any size
are made in one go; the parts that are constants are copied, and plain methods and `__proto__: null` belong to that.

**Fields of classes.** The initialisers of a class, one function each, are also compiled as one (`join_fields`, `compile_class.blood`) once a class made some objects, if
none of them can tell. `RunFields` calls it, so constructor and fields become one piece of code.

**Private methods** are one property of each instance, however many the class has (`mark_class`, `compile_class.blood`). Its key is a symbol made for each evaluation of the class, the *brand*, and
its value a hidden object with the methods and accessors under their names. The symbol of such a name knows its brand (`Sym.brand`), so `o.#m()` and `#m in o` look for the brand in the object
(`find_private`); a name that lives keeps the brand alive, whose number would mean something else otherwise. Neither the hidden object nor what has it under the brand ever changes, so an object
of a known shape has known methods: these are constants in machine code, and so is what `RunFields` gives an object. That holds as long as the numbers of the symbols mean the same: those that
machine code knows stay in use while there is such code (`vm.jit.brands`), or a class made after another one was freed would be taken for that. A class without fields needs no call for it. Static private methods
are properties of the class itself, as it has them only once. Debuggers and heap snapshots are told of the methods as if each object had them (`private_props`, `heap_prop`).

**Bound functions** (`jit_call_bound`) are called like their target, with `this` from the bound one. One of a native function without arguments of its own, as `Function.prototype.call.bind(Object.prototype.hasOwnProperty)`,
turns into its target right on the stack (`jit_unbind`): the instruction stays the same call, so all that is known about `g.call(…)` applies, and leaving the code needs nothing special. Where many functions
are called at one place, the shared code for calls puts the target, its `this` and its arguments in the place of the bound function and begins again (`unbind` in jit_run.blood), up to 16 times; how many arguments a call has
is therefore read from the stack when it leaves the code there. **Rest in a pattern** (`CopyRestBut`) and spread copy by shape,
symbols included. A computed key that the rest leaves out waits in a local of its own; the code is made for the key that it met there. For
another shape or key the code goes on in a piece that knows all that was known before (`jit_look_again`), a few times: after an ordinary exit nobody would know any more that the object to be filled is new.

**Computed keys in literals** (`DefineElem`). A constant name or a symbol that is mostly the same becomes a property like one that is written out (`jit_define_known`). Other names, and those behind a computed one, since
the shape is not known from there on, go by the table of places, which the interpreter fills for them (`jit_note_place`), but not where an assignment would meet a setter: a literal defines, it does not assign.

**Searches that the table does not know.** The interpreter fills the table of places, but a program that is hot no longer asks it. So a search among the few names of an ordinary object enters what it finds itself
(`jit_shared_enter`), and `hasOwnProperty` looks there first, as who asks it mostly reads that property next. Small dictionaries without a prototype (listeners, headers) have no shape to go by; their names are compared one by one (`jit_shared_dictionary`).

**What is known of new objects.** An object made in this piece of code has a name of its own in the facts (`UNNAMED`, `MADE`): a store to one cannot change what is known of
another. Arrays made here have their elements followed (`CA_LIST`), so a literal that is spread or taken apart at once costs little more than its values.
A number in a fact must mean the same in every piece of code of a function, since a later piece goes on in versions of earlier ones: for an array made here that is its
length and room (`Fact.says`), and not which of `Jc.lists` it is, which ends with the piece.

**Objects that are never made** (jit_unmade.blood). A function that returns two numbers in an object, for a caller that takes it apart at once, is how libraries for hashes write their rounds. Where the function is
a part of its caller the values stay on the stack, above a slot that stands for the object (`Level.un`). An exit goes back to where the literal begins, since nothing that anybody could see has happened up to the end of the literal:
only instructions of `seen_by_none` are let through. After that nothing may leave until the object is gone. Whatever else wants the object makes the piece start over, with one there (`JitState.makes`). `BODE_JIT=makes` turns it off.

**Words without a sign.** What is read from a `Uint32Array` stays an integer of 32 bits without a sign (`Slot.under` = `WIDE_BITS`) in variables that a loop assigns from such an array only (`JitLoop.read`). As a number with a sign it would not fit half of
the time, and a test for that at the end of each round is wrong as often. The remainder by a constant is a multiplication by its reciprocal where the operand has few enough bits (`Jc.remainder`). So are `Math.floor(i / 3)` and `i / 3 | 0` of an integer (`jit_quotient`). `x / 2 ** n` is a shift where the next instruction
takes only the lower 32 bits of its whole part, as in `low / 2 ** 32 | 0` (`jit_half_quotient`), and otherwise a multiplication.

**Counted and not built** (December 2026, in the programs of `tools/bench/programs.mjs`: tsc, babel, eslint, prettier, webpack). Look here before starting one of these again.
- *Objects that are never made*, as nothing outside the function sees them: at most 2 % of the objects made in babel and eslint, 6 % in tsc and webpack, 17 % in prettier; at 11 ns each that is 0.3 % of the
  time at best. Node without its own escape analysis allocates 3 to 20 % more in these programs and takes the same time.
- *Closures that are never stored*: 14 ns each (Node 9 to 11), 0.4 to 0.7 % of the time.
- *Property access where many shapes arrive*: 64 to 93 % of the looks into `vm.jit.places` come from places that met more than 8 shapes, and 99.6 to 99.9 % of them find their entry. A loop that reads one
  property of 2 to 32 shapes takes 2.0 ns a round, of one shape 1.7 (Node 0.9 to 3.9, and 0.7). All instructions of properties together are roughly 13 % of the time in eslint, babel and prettier and 6 %
  in tsc. These shares are from samples of the program counter and rough; misses of the cache were not counted.
- *Machine code made on another thread*: 15 to 22 % of the time of large programs, but in tens of thousands of pieces of some 10 µs. What could be handed over is 2 to 8 % of the clock at most. The table
  of all shares, beside Node with one thread and with all, is in `docs/LARGE.md` ("Other threads").
- *Built-in functions* (January 2027, by `tools/bench/builtins.mjs --calls`). Parts of texts that refer to the whole from 32 units on instead of 512: 2 % of the cuts in tsc have 128 to 511 units, in all
  less than 1 ms, and the code that joins short texts relies on them never being parts. `push` and `pop` on objects: at most 1 ns a call, 0.1 % of prettier. `byteLength`,
  `byteOffset` and `buffer` read from the view alone as long as no buffer lost bytes: 6.1 → 4.2 ns, but -0.1, 0 and -2 % in `pages`, which asks 7,200 times for each answer, and whatever takes bytes from a
  buffer, snapshots and the library itself would have to keep to it. What is left of `map`, `filter`, `some` and
  `forEach` on short lists is the closure, the new list and the call; of `exec`, `slice` and `substring` the text that they make.
- *Short texts without a block of their own* (January 2027, tried): up to 16 units in a second table beside that of the strings, a row of 32 bytes for each entry. To cut 4 characters out took 13.6 ns instead of
  23.8, 12 characters 15.9 instead of 20.3. But `notes`, which makes about 113 texts of up to 12 characters for an answer, needed 61.7 and 63.6 µs against 63.7 and 63.0, and `pages`, which makes 395, 305 and 293 against
  298 and 294. Memory at most grew from 91 to 99 MB there and from 52 to 62 here, as new texts go round through all entries and so touch all rows. Entries that are 24 bytes larger, with the text inside, would
  have cost webpack, prettier, babel and eslint 0.5 to 0.7 % of their memory by the census of what lives, and programs of 34 MB 1.6 %.
- *Not making functions that only a built-in one calls* (`list.some((x) => …)`; January 2027, counted with the JIT off and sampled by instruction). Functions and scopes for a request: `graph` 500 and 267,
  `nest` 114 and 106, `pages` 109 and 46, `shop` 73 and 69, `passage` 62 and 61, `chat` 50 and 73, `notes` 46 and 34, `stock` 29 and 23, `accounts` 22 and 16; tsc makes 1.15 million functions in all. To make them
  takes 4 to 6 % of the time in `graph`, about 4 in `nest`, 2 to 2.6 in `notes`, 2 in `shop` and 0.5 in `pages`, on three machines, and 60 to 75 % of that is taking the place of an object. A quarter of the
  functions in `graph` and a third in `nest` are handed to a built-in function or called at once: at most 1.4 to 1.9 % in both, if their scopes went too, and below 1.5 without `then`, which keeps them.
- *Marking only the scopes of the own call when machine code makes a function* (January 2027, built and left): it reads the next scope up each time and finds it marked already. Without that `MakeClosure` took 7.6 µs
  instead of 9.1 in `graph`, 2.4 instead of 3.2 in `nest`, 2.1 instead of 2.5 in `shop` and 1.1 instead of 1.4 in `notes`: 0.2 to 0.6 % of a request. For that `eval` and the debugger, which do not mark the
  scopes around what they make, would have to, and a scope that a loop uses again while a function keeps it is a wrong result. `tests/smoke/scopes_kept.js` looks for that.
- *A shorter way to native functions*, and *one call for many jobs of the thread pool*: at most 0.25 % of the time, and slower where files are served. Both are in `docs/LARGE.md` too.

**Taking a register.** `take` and `take_x` give a free register, and if there is none, one whose value they put away first. What was read from the compiler's state before (where a value is, which
register has it, the number of a fact) may be wrong afterwards, unless it is pinned or looked up again, and rax, xmm0 and the flags may be overwritten. All this costs nothing while there are free
registers, so a mistake shows only in programs with many values alive: until January 2027 nine of them stayed unseen through all suites. The rules:

- Whatever is needed in registers is taken first, then the exit is made (`side`, `other_way`, `way`), then comes the code that jumps to it. An exit says what the registers held when it was made.
- No register is taken between two jumps to the same label of an instruction, or between a jump and its label, as only one of the two ways would put the old value away.
- Nothing stays in rax, xmm0 or the flags over a take.

`BODE_JIT=check` and `spoil` find what breaks them when the code is made, whatever the program does then, and end the process (`Asm.took`). No place needs an exception. Each of the eight mistakes
of that kind that were found in January 2027, put back alone, ends smoke tests that are older than the check, but for one in `bind`, which needed a new one. Not noticed is a value in rax for shared
code when a register is taken between the two, what a jump back brings, and an exit that is made only after `result` or `own` gave back the register of an operand and something was written to it:
the operand is still said to be there. What was read from the state and not looked up again is found by `BODE_JIT=greedy,spoil`, as it goes wrong in
most programs: `greedy` takes registers from other values although there are free ones, mostly the one that was used last, and `spoil` overwrites the register and the three above. `tight:N` leaves N
registers of each kind (6 without a number; with 5, 30 of 100 pieces of code cannot be made) and finds less.

**What shared code changes.** A comment before each piece of shared code says which registers are its results and which are lost, and whoever calls it relies on that. Where the comment or the
caller is wrong, a value is gone only if it happened to be in that register. `node tools/codecheck.mjs` looks at the finished code instead: it runs the smoke tests, takes the code out of the memory
of the process, disassembles it, works out from the instructions which registers each piece of shared code changes (what it puts on the stack and takes back does not count), and follows from each
call what is read afterwards. What was changed and is no result, yet read, is told with the instruction of the program and the place in `src/`. Results besides rax are in `RESULTS` there: a new
piece of shared code that gives more needs a line, and a name where `BODE_JIT=map` tells the addresses (`Vm.jit_shared_code`, or `Asm.name` if no field has it). Each run begins with the proof that it
still sees something: it leaves out the saving of a register in five places, which has to be told. It cannot see a value that the compiler writes over within an instruction, as by `take`.

**Checking what is believed.** Most faults of the JIT are a belief that is no longer so: a fact that somebody forgot to end, a register that has something else, a local that is still
read. They do harm only in the rare program where all comes together, and then far from the cause. With `BODE_JIT=check` machine code calls `jit_verify` (`jit_check.blood`) where a piece or a
way begins, on every way into a version, and after each instruction that wrote into an object; with `check:2` before every instruction. It compares each slot, copy, constant and fact with
what is there, says which one is wrong and where, and ends the process. It also spoils the homes of locals that count as dead, so whoever still reads one is found. Results stay the same, so all test
suites can run with it; a place that is come to very often is looked at only now and then (`CHECK_EACH`). `check:tell` as well goes on after what it finds, and `check:tell:FILE` adds that to a file. Whoever adds a kind of fact says in `jit_verify_fact` what it means, and whoever changes
what one means does it there first. `check:0` only looks after each marking whether something was missed, as `check` does too.
Memory is less exact with these switches: the smoke test `memory`, which allows 60 MB, grows by 33 MB as it is, by 58 with `always`, where all code is compiled that runs once, and by about 8 more
with `always,check`, since the checks are code as well. So it can fail there without a leak. `jitfuzz --every` gives each process more memory than the other modes.

| What is believed | What has to be so |
|---|---|
| A slot has a place | There is a value of a possible kind, and the object, string or symbol that it names exists |
| Its type, `bits` | The value is of that type; an integer has no fraction, is not -0 and is at most 2^`bits` |
| It is not `dirty` | Its home has the same value |
| `from`, `AT_SLOT` | It is the same value as in the local, constant object or property of that name, and as in all others of that name |
| A local is dead | Nobody reads it: its home is spoiled |
| `seen` | What is on top is what that property holds |
| ADDR, ELEMS, BYTES, UNITS, ENV | The registers have the address and the length; ELEMS is an array, BYTES a typed array of that kind and with a fixed length |
| SHAPE, SAME, FUN, ARRAY, PLAIN, COLL | The object has this shape, is this object, a closure of this function and realm, an array, an ordinary object, a map or set or iterator of this kind |
| AWAY, IN | The two words in memory have the address and the length of the array; it has an element, and no hole, at the index in the register |
| WHOLE, LIST | The array is as long as it has elements; for LIST just so many, none missing, with the room that is promised |
| OPEN | The object is extensible, no prototype that something depends on, and has the room |
| NUM, HAS | The property is that integer, also in the register; it is that object |
| ROOT, GLOBAL, EPOCH, ROOM | The outermost scope is this one; the global name is that property (and can be written); nothing changed `vm.epoch`; there is room for frames |

`WAS` says what was, so there is nothing to compare. What is *not* looked at: the values that a piece holds in registers of its own in the middle of an instruction, and shared code (`vm.jit.list`, barriers).

**Handlers.** The start of a `try` is only noted (`c.tries`); it goes to `vm.handlers` before something that can throw or leave.

**Generators and async functions** keep in `Frame.ret` where machine code goes on, and `run` enters there. The address does not
survive `jit_outdate`; the interpreter goes on then.
A value that nobody reads is not written to the frame, which then still has the one before. Elsewhere that does not matter for long, but a frame that waits at `await` would keep what
`x = null` was to let go. So the home of such a variable becomes undefined in functions that can wait (`JitFun.waits`, `Jc.is_over`, and on the way out `Jc.stub`).
The variable of a `catch` block is emptied at each way out of the block in such functions (`Ctl.Caught`): what it holds is mostly an error with its stack.
A `for…of` over a generator does not start the interpreter for each value. The frame of the generator lies on that of the loop, without being an `entry` (it is *stepped*), and `yield` hands
its value over like a return; `raw_sites` adds the `next` that traces show. Whoever takes frames away has to tell such a generator (`gen_left`).
Many loops want one value or a few, so what comes before and after costs more than the steps. All of it is shared code in `jit_gen.blood`: the call of a generator function, which
makes the object and takes the frame away again (`gen_out`), the loop's `[Symbol.iterator]` and `next`, which are pinned (`jit_self_iter`), the first step, the end
(`gen_end`, which goes back to a jump that every such loop has `AFTER_LAST` bytes behind the place for a value) and the `return()` of a loop that is left (`gen_close`). That one runs
nothing: whatever is to be done on the way out of a generator, `finally` or closing another iterator, has a handler of exceptions, and with a handler it is the interpreter's. `yield*` has none: a generator that waits in one is marked (`SUSP_YIELD_STAR`), which is the interpreter's too.
`step_in` and `step_out` take the handlers along, so a generator may `yield` within `try` or `for…of`.
Others step generators in the same way. `[...x]` has a loop of its own for them (`SpreadSteps`, `Collect`); machine code leaves that loop out, as if it were not there, until the function has met a generator
(`jit_met_spread`), or every function with a spread would be one with a loop, which is not made a part of its callers. `yield*` goes through arrays, strings, maps and sets as `for…of` does
(`Pairs`; an iterator is made when `throw` or `return` arrives), steps generators (`StarStep`), and calls the `next` of what a program made itself. The result objects of that it hands on as they are; but a loop
that waits for the value gets `value` at once, if the object is an ordinary one with `done` and `value` of its own (`jit_yield_raw`). `next` called by hand is a
step whose caller wants a result object: `GenState.ended` has `AS_RESULT` then, and `yield` and `return` make the object before they do anything else, so that they can still leave it to the interpreter.
In the interpreter it is the instruction of the caller that tells what becomes of a value (`gen_give`, `steps_end`). Not stepped are `Array.from`, `new Set` and other natives, and patterns.
A generator that is over gives its `GenState` back at once, as async functions do, and has that in place 0 from then on. So the next one finds one with room for its stack.

Iterators that a program writes itself are not stepped, but their methods are called like any other function, instead of by a nested run of the interpreter for each `next()`. The instructions
that walk through something (`GetIter`, `IterStep`, `IterClose`, `IterRegsNext`, `IterRegsClose`, `SpreadSteps`, `StarOwn`) name a place `own`. When the method they need is a closure they put it and
its receiver on the stack and go there, where an ordinary `Call` follows, then `IterResult` (throws unless that is an object) and the reads of `done` and, if there is more, `value`. So
machine code can make `next` a part of the loop, and the result object needs no memory then. `next` is read once, at the start; `return` when the loop is left, and not after an error in `next`,
`done` or `value`. An element that a pattern leaves out (`[a, , b]`) is stepped over without a read of `value` (`skips_element`). When a loop is left by a throw, `IterCloseQuiet` still calls from within. Machine code leaves the code at `own` out until the function has met such an object (`jit_met_spread`, as with
generators), so that loops over arrays do not get larger. In Node's library there is no such code at all, and `own` is the next instruction: it would make the binary 180 KB larger for
objects that the library hardly ever walks through. Still called from within are what natives walk through (`Array.from`, `new Set`), the rest of a pattern, and spreads in calls.
For the natives that stays so: one element takes 98 to 166 ns there and 26 to 59 in Node, but large programs hardly ever give them such an object, and it would need another kind of stand-in.

**Memory** for code is one reserved region of 64 MB for each engine. It is a file in memory that is mapped twice (`jit_take_twin`):

- No address is ever writable and executable. The region can be read and run, and `vm.jit.twin` can be read and written; neither changes. The system would put the two side by side, so the
  second gets an address by chance (26 bits of it; not in the last 64 GB, into which the stack grows), and the one does not tell the other. It is only in `vm.jit` and in the code of `writer`. No view or property of a program leads there,
  but native addons can read all memory of the process.
- The file is made with `MFD_CLOEXEC` and, where the system knows it (Linux 6.3), `MFD_EXEC`. Once the writable mapping is there it gets the seals `SHRINK`, `GROW`, `FUTURE_WRITE` and `SEAL`:
  no other writable mapping of it can be made, and that of the region cannot become one. Then it is closed. A child that starts a program inherits neither the file nor the mappings.
  Both are shared memory, however: when an addon calls `fork` and goes on with JavaScript in both processes, they would write into each other's code. Node does not support that either.
- Linux counts the pages of code twice in the resident memory of the process, and so in `process.memoryUsage().rss`, although they are there once: some MB for large programs. To compare the
  memory of two versions, or with Node, take `Pss` of `/proc/PID/smaps_rollup`.
- `writer` ends with an instruction that makes the processor read the code anew, since it may not notice a change made by another address.
- Files in memory do not get large pages by themselves on most systems, so `writer`'s caller asks for one whenever the code reaches the next 2 MB (`jit_large_page`).
- `--jitless` and `BODE_JIT=off` make none of this. The option may come from the environment or a file, so there is no machine code until the library has read all of them (`jit_wait`, `jit_decide`).

Where the system refuses that (`vm.memfd_noexec`, filters for system calls, limits on addresses or the size of files), a page is writable or executable, never both. This costs two
system calls for each piece of code, and no code is changed later: ways that are rarely taken are all made at once, which takes three times the memory, and nothing waits for values
(`look_later`), so large programs are slower. `BODE_JIT=twinless` chooses this way on any machine.

*What this does not protect from.* Until December 2026 bode used the memory keys of processors that have them (`pkey_mprotect`), and most machines in the cloud do not. For somebody who has found
a mistake in bode that lets a program write to any address, the difference is this:

| | Two mappings | Memory keys |
|---|---|---|
| Writes only, without reading memory first | has to guess the address: code is not found | writing to code is refused at any address |
| Writes and reads anywhere | finds the address in `vm.jit` and can write code of their own | has to misuse `writer`, or what is there of code, by false return addresses; or to change code before it is written |
| Without any such mistake | nothing | nothing |

The address is no secret from a program that can read files: `/proc/self/maps` names both. With `/proc/self/mem` such a program can write to all of its own memory anyway, in Node too, unless
`--permission` forbids it to read and write those files.

So with keys the last step of such an attack is harder, and not impossible: neither way protects return addresses, function pointers or what the compiler has in hand. We gave that up for one way that is
the same on all machines, and so is tested everywhere. Whoever runs code they do not trust needs a sandbox around the process, as with Node, and may use `--jitless` too.

When the region is full all code is dropped and `vm.jit.turn` goes up, which tells everybody with an address in hand. This is so with less than 1 MB left, or when a piece did not
fit (`vm.jit.full`). Nothing is written outside of the region, whatever the size of a piece. `BODE_JIT=small` has 2 MB only, for tests.

Beside the code there are lists of exits, ways and functions, which grow in the memory of everybody else, where an allocation that fails ends the process. So where the address space is limited (`ulimit -v`), a piece
is only made while 16 MB and what the lists may grow by are free (`jit_has_memory`). If not, all code goes, the program goes on in the interpreter, and 200 pieces later somebody asks again.

**New objects and strings** get blocks that machine code took from dead ones (`vm.jit.blocks`, a list by size), and ask `malloc` when a list is empty. What a list has too much of goes back at the stops.
Properties, elements and units in blocks of less than 64 bytes come from Blood's own allocator; machine code neither makes nor frees those. Strings are swept in machine code too.
What an allocation still costs, and what would change that, is in `docs/ALLOCATION.md`.

**Dead maps and sets** with few entries (`FEW_ENTRIES`) are wiped by the sweep itself, in machine code (`sweep_map`) as in Blood (`map_release`), so that the next ones get place, entries and
hash table while these are still in the caches. WORDS_WARM counts them: `cool_maps` gives the memory back that nobody has taken by the next collection. Kinds that need more, as `k_owners` says, are
noted, and freed at the next stop (`free_late`). `clear()` of a map or set does the same with one that lives (`MAP_CLEAR`, `wipe_store`): most that are cleared
in large programs are empty or have a handful of entries.

**Runs of elements** are copied by two pieces of shared code (`jit_lists.blood`): `vm.jit.list` makes a new array of a run, `vm.jit.extend` appends one. Both give up at a hole, which shows what
prototypes have, and then the native function or the interpreter does all of it. What makes a call plain (the iterator, `Symbol.species`, `isConcatSpreadable`) is looked at while
translating and stays true as long as `vm.epoch` does (`raw_kinds`); a class derived from Map or Set is gone through like these as long as it has no iterator of its own (`derived_iterates`). Lists of up to 128 elements get twice their room when they grow, from the lists of blocks (`vm.jit.more_room`).
`list_values` and `extend_values` do the same with the entries of a set or map, which are values of 16 bytes and have a hole where one was deleted: `[...set]`, `Array.from(set)`, `[...map.keys()]` and
`[...map.values()]`, where the iterator is an object and is left at its end. The other way round, `coll_fill` makes a set or map of a list without asking for `add` or `set`, as long as they are the
library's (`RAW_ADDERS`). `Math.max(...list)` and `Math.min(...list)` read the list in place (`jit_most_of`).

**BigInts** have no type of their own among those of slots: one is a cell like any other value of type SOME, whose hint says that it was a BigInt when the code was compiled. The code
reads the two numbers from `vm.bigints`, and shared code (`vm.jit.big_ops`) calculates, takes a free place of the table and gives the cell of the result, for `BigInt(number)` too. Where one is not `small` or the
result has more than 64 bits, the code takes a free cell that has memory for as many words and calls `bode_big_op`, which writes the result there and asks for no memory of its own: numbers of up to 192 words (12,288 bits).
Comparisons go over the words in machine code. What is larger, `**`, a division by zero, and the moment when no place is free or a collection is due are the interpreter's, for that one instruction. The cells of literals are kept in
`vm.bigints.baked`, as the numbers stand in the code, until all code is dropped (`jit_drop`).

Cells with memory for words are of seven sizes (`WIDE_ROOM`), and those that a collection frees keep it, in a list for each size whose heads stand in `vm.jit.words`, so that a sum of 256 bits takes neither `malloc` nor
a list of words made for the moment. What lies there unused beyond `WIDE_KEEP` goes back at a collection. A divisor keeps its inverse in its cell (`n`): `x % p` with the same `p` over and over calculates it once.
None of this takes the same time for all numbers. `node:crypto` has its own (`crypto_bn.blood`).

**The collector.** `Vm.jit_mark` follows ordinary objects, arrays, closures and scopes in machine code, and asks for the memory of what comes next while it looks at
the present one; other kinds it hands to `mark_kind`. Without a layout, or in a
collection that tidies up (`tidy.blood`), all of it is done in Blood, and so it must stay complete there:
a new kind of object needs nothing here, but a new reference in one of these four does. Objects with more than 65536 properties and elements
are followed in Blood too (`jit_mark_large`): the lists would need room for all of their elements at once.
A closure keeps its realm. `vm.jit.realms_met` has a byte for each: with the first closure of a realm it goes to `mark_realm`, and the others only look at that byte.

**Pauses.** Machine code does not allocate without looking at `gc_threshold`, and collections happen only between instructions, with
everything at home. Under a time limit, or when a signal or an alarm is waited for (`vm.deadline`), code is compiled that counts its backward jumps and calls and
pauses now and then for the interpreter to look at the clock.

Rules for changes elsewhere:

- A new instruction needs nothing, but add it to `stack_effect` (without, machine code ends there), to `jump_targets` if it jumps, to
  `result_type` if that is known, and to `jit_scan` if it reads or writes locals. If it overwrites the first instruction of a sequence, `jit_op_at` must
  find the original.
- `exec_op` must do all instructions fully, those with a fast way in `exec` too.
- Fields that `jit_layout` looks for may move, but not change their meaning. If a check there fails the JIT is off:
  `BODE_JIT=log` tells which.
- Whoever changes what machine code relies on advances `vm.epoch` (prototypes: see shape.blood) or calls `vm.jit_outdate`. Values of properties may change freely, so
  code checks those it was compiled for.
- `Obj.elems` of an array has no meaning beyond its length; `Empty` is a hole. Vectors take their memory from `malloc`.
- Array methods in `b_array.blood` go by indexes, as the standard says, and at a hole ask `Vm.holes` how far they may go on at once. That looks at all
  properties the array has, so it does so only after as many holes as there are properties; nothing is kept that a callback could make wrong.
- A translation first makes all checks that can leave (`side`), while the operands are on the stack, then does the work, then pops and pushes. It asks for registers
  before it uses rax, rcx, rdx or the flags.

**When to compile.** A function is translated after 300 calls, a loop after some 600 rounds. That suits programs that run once: most of their functions never get there. A
server runs its functions once for each request, so it would answer the first 300 requests in the interpreter, at several times the price. When the event loop has waited four
times, the program counts as a server, and 75 calls are enough (`HEAT_SERVING`). In a turn that has taken longer than 2 ms it is 300 again (`TURN_LONG`): such a turn
loads modules, say, and what it calls often may never be called again. All functions of a server get hot at the same request, and so do those that a new kind of request needs. So a
turn makes machine code for half a millisecond (`TURN_BUDGET`), and after that only as long as it has run already. What has to wait goes on in the interpreter and asks again at its
next call (`jit_turn`, `jit_may`, `jit_cold`). `BODE_JIT=time` tells when each piece was made and how long that took; `heat:N`, `serve:N`, `budget:N` and `long:N` change these limits
(heat is four times the calls; the last two are in µs).

**When to start over.** Code that relies on `vm.epoch` (`JitFun.relies`) is forgotten when it finds that this has advanced; other code stays. A function is never given up for that: after
`AGAIN_AT_ONCE` times it waits, each time twice as long, until it is compiled once more (upper half of `JT_AGAIN`).
When a script is gone, the numbers of its functions go to others. A number that machine code of a living script has in it (`vm.jit.known`) is withheld (`vm.jit.withheld`) and not given again until all machine code
goes; only when `WITHHELD_MOST` wait does it go for that. It also goes when most of it, and 1 MB, is code of functions that are gone, or of realms that are (`vm.jit.dead`). `BODE_JIT=log` tells why machine code was dropped, and which objects of which realms outdated it.
Shapes that no object has any more are let go when there are 200,000 (`trim_shapes`) or 500 contexts are gone, and their numbers are used again. Those that machine code has stay whole (`jit_keep_shapes`): whoever
writes a shape into code takes it from `Jc.told`, calls `Jc.knows`, or adds a fact with it, and `BODE_JIT=check` ends the program at one that nobody told. Not those that begin with a prototype that is gone, as no object can get one again: of these only the numbers wait until the code goes, and so
does every number that looks like one in the bytes of the code. (To keep those shapes as well made memory grow with each context.) All numbers of shapes have the same upper bits (`SHAPE_MARK`), which hardly any other bytes of code do: most
of what was found without these were no shapes at all. `place(s)` is where a shape is in `Shapes.info`. The assembler notes each number that it writes and that looks like a shape
(`Asm.marked`), and the check goes through these, as single bytes may be anything: 44 is the upper byte of the mark and a common number behind an address. A program may have
such numbers too, as `x ^ 0x2C000190`, or an `11 << 26` and a sum that are worked out while compiling: these are constants in slots, which `Jc.note_numbers` notes in checked code, with those that an instruction makes of them, and the
check leaves them out (`tests/smoke/program_numbers.js`). In the code they do no harm: nothing compares them with the shape of an object, and a shape that has the number by chance keeps it a little longer. `tests/smoke/shape_numbers.js` gives numbers out again
under code that stays hot. To see that both still notice something, break it on purpose: leave `Jc.knows` out of `Jc.stamp` (what code gives to objects that it makes), or out of `Jc.told` and `Jc.add_fact` (what it compares).
Each has to end that test with `BODE_JIT=check`, and the second one goes wrong with `BODE_JIT=always BODE_GC=shapes,3000` even without the check. `BODE_GC=log` tells how long each trim took. Whoever keeps shapes in a table for machine code has to
take those out of it in `trim_shapes` that are not `live`, as `jit_trim_places` and the inline caches do: what was learned of the others stays. `tests/smoke/shape_places.js` is the test of that
(a trim that stopped at the first part of the table of places crashed it; neither `gc()` nor objects with prototypes of their own will do there, as both empty the table). `BODE_GC=shapes,2000` does it at every collection. To drop all code instead cost programs that make contexts all the time 8 %.
A trim takes some 20 ms in such a program, and what 500 contexts leave behind some 1 MB: to do it more often is not worth it.

**Bytes** (`jit_bytes.blood`, `jit_buffers.blood`). Making a Buffer or a typed array, of zeros, of a text or of an array of numbers, `set`, `write`, `toString`, `byteLength`, `equals`, `compare`, `copy`
and TextEncoder and TextDecoder do not leave machine code while the texts are ASCII (or hex or base64 without anything odd in it), the bytes not too many and the views ordinary. The shared routines
(`vm.jit.raws`) know nothing of objects: they get addresses and lengths, which the caller has compared, and one that meets something else says so before the program could see anything of
it. What it wrote until then is written again: the call is done anew by Blood. The memory of a small dead buffer goes to the lists of blocks, like that of objects: machine code
does that at each stop (`jit_free_bytes`), and `keep_block` for what it leaves, as when some memory is shared, borrowed or an addon's.
A native whose argument was a parameter with a default (`decode(input = undefined)`) must look at its type itself: the compiler has no guess of it after the default.
The library calls the methods of typed arrays as `fill.call(this, …)`, so that no program can come between; `fill`, `set`, `slice` and `subarray` are done in place there, too (`jit_call_in_place`),
and so is `list[Symbol.iterator].call(list)`, which TypeScript makes of `for (… of list)`.
An `instanceof` that has met several classes asks the table for `Symbol.hasInstance`, which must be that of Function.prototype, and for `prototype` (`jit_instance_any`).
So does one that has met values of too many types, or a variable that callbacks share, of whose type nothing is known; `typeof` of such a variable compares the tags (`type_of_any`).
What looks at each argument in JavaScript first costs more than the work itself for a short Buffer: `Buffer.from(arrayBuffer, …)`, `fill` and `indexOf` ask Blood once (`sys.viewBytes`, `fillBytes`,
`isAnyBuffer`), which does the usual case or says that it did not, and the JavaScript that knows all the rest goes on. One byte is looked for 16 at a time (`BW_FIND`).

**A text that is compared with texts of the program** (`switch`, chains of `===`) is first looked at for itself, then, if the same variable comes a second time, for whether it is an atom (`CA_ATOM`). Two atoms are the same
text only if they have the same number, so each further case is one comparison. A text that was made while the program ran leaves machine code there once, and is then compared by length and content as before.

**Places in typed arrays.** To find where the elements of a typed array are takes a dozen checks. What they gave is a fact, `CA_BYTES`, in two registers, and hash functions have more numbers
than there are registers. So `put_beside` writes both into `vm.jit.words` when their registers are needed (`CA_BESIDE`), once, and `known_bytes` loads the address again; the length can be
compared in memory. A constant index is a part of the address, and compared only if it is larger than all before it (`CA_LEAST`). These facts end together, with any call. `fill` with a number
is shared code that writes 16 bytes at a time.
What is less than a power of two (`i & 15`, `x >>> 28`) says so in its slot (`Slot.under`), and needs no comparison where the array is known to be that long.

**Elements of arrays in tight loops.** A multiply loop over two lists has more values than registers, and it used to work out where the elements are at each of its four accesses. In a loop
`CA_ELEMS` now goes the way of `CA_BYTES`: `evict` writes the two numbers beside (`CA_AWAY`, in the same pairs, of which a typed array can take one away), a later access loads the address and
compares the length in memory. Other than with typed arrays all of that is over when any array may have got more or fewer elements (`drop_lengths`, `has_grown`; `Fact.is_length` says which
facts these are). `CA_IN` says that a list has an element, and no hole, at the index in a register: the second look in `list[i] & a; list[i] >> b` and the store in `list[i] += x` compare
nothing. It ends where paths meet, as nobody compares registers there. `jit_read_as` looks at what comes after a read: if only the lower 32 bits count, or the number meets an integer or is an
index itself, it is converted straight out of memory. What is no number there is NaN to the processor, so that this needs no look at the tag.

Programs read past the end of typed arrays, as parsers do that look at the next byte. Such a read left machine code, and after three of them that place never came back to it. Where it happened twice,
the code now makes undefined itself (`jit_get_outside`), a store outside goes past the store, and the shared code for places that meet many kinds of objects reads every kind of typed array
(`jit_shared_typed`). Keys that are no indexes at all, as -1 or 1.5, are never looked up on prototypes there.

**Typed arrays made of others.** `new Uint8Array(buffer, at, n)`, `new DataView(buffer)`, `new Uint8Array(other)`, `slice`, `Uint8Array.from(other)` and `set` are done in place while everything is as
it was built: the iterator, `constructor` and `Symbol.species` untouched, the buffer of a fixed length and there, the kinds of elements with the same bits (`same_bits`). All else is
Blood's (b_typed.blood), which copies from memory to memory as soon as no code of the program can run between two elements.
One that machine code has just made has no object to look at while compiling: its shape says of which kind it is (`jit_typed_kind`).
`x << n | x >>> 32 - n` is found by looking ahead from the first shift (`jit_rotated`), also in a small function that became a part of its caller: one instruction. With two variables,
as for the halves of 64 bits, it is one as well.

**Sums with elements.** An element of an array is read as a double. Where one that was an integer meets an integer, it becomes one at once (`Jc.loaded_small`), unless that failed at this place before: in
`sum = sum + list[i] | 0` each round would otherwise wait until the sum of the one before has been turned into a double and back. So is a product that such a sum takes in, `sum = sum + a[i] * b[i] | 0`, with `>>> 0`,
`& mask` and the like too (`jit_meets_int`): 1.2 ns a round instead of 4.3. Where no sum waits, as in `(a[i] * b[i] + c) >> 8`, products stay doubles: to turn both factors first took 7.3 ns instead of 4.3.

**Typed arrays that are as long as their buffer** take their length from there (`jit_bytes`, `jit_shared_typed`): only a call can change it, and after a call nothing is known of the elements any more.

**DataView** (`jit_dataview.blood`). `getUint32` and its kin stand where the call would. The address and the length of a view are a fact like those of a typed array (`CA_BYTES`, with `DATA_VIEW`
for the kind of elements), which any call ends, as it could detach or cut the buffer; the offset is compared with the length each time. When the order of the bytes is only known then, both are
calculated and one is taken. Views whose length follows the buffer, immutable buffers, BigInts that are no small ones, and half floats are the function's, and so is everything that throws.

**Strings in classes** (`\p{RGI_Emoji}`, `[\q{abc|d}]` with the flag `v`; `emit_strings`). The longest string that is there wins, and one of the 2,600 emoji at most is: strings with the same beginning share it,
and `RO_FORK` finds the next character among many by halves. It looks at one character and goes one of two ways for good, so that nothing is left to come back to.

**Regular expressions** (`jit_regexp`). A pattern that has searched 60 times, or whose search goes on for long or keeps many choices (`RxMatcher.most`), is translated from the bytecode of
`regexp_exec`, which remains the definition: a search that has begun there begins again in machine code with the attempt it was at. The code works on one block
of words (captures, registers of loops, places of lookarounds) and a stack of its own for backtracking, whose entries end with the address to go on at. Both stacks have a limit (`RX_DEEPEST`), behind which V8's RangeError comes. It leaves
to get more stack, to look at the clock (each failed path burns fuel), and for backreferences that ignore case, go backwards or have several groups, and is
entered again where it was. `study` finds out first which characters can come at each instruction: a repetition whose characters cannot begin what follows
leaves no choices, one that can leaves a single entry for the whole run, and a search skips to where a match can begin, 8 units at a time. `jit_rx_ahead` looks further:
it knows for each of the next three units which ones a way can go on with. An alternation of many ways, or of ways that begin alike, looks these up in tables with a bit for each way (all of four or more do with `BODE_JIT=always`), and jumps straight to the
first one that is possible; if another one is possible too, an entry on the stack has the bits of those that are left. A search uses the same sets as two tables of 16 bytes for each unit
(`sift`), or goes one by one when so many places are worth a try that skipping would not pay (`cost_of`; how often units come up is a guess, `RX_OFTEN`). Units from 128 on count as one:
the tables only ever let through too much, never too little. A pattern that always ends with the text and has no loops, like `\.[jt]s$`, is searched only where so little is left of it
(`farthest_start`). A search that has failed 20,000 times looks a little at each pause whether the text has units for all that a match cannot do without (`regexp_needs`), in the interpreter, too: `(a+)+b` would try
twice as many ways for each `a` more in a text without `b`. It looks no sooner, so that others pay nothing for it. A test in `jit_regexp` runs patterns over texts that lie against a page without access, before and behind. What the
compiler refuses (very large patterns or sets) stays with the interpreter. The code belongs to its program and is forgotten with it (`rx_forget`), and lies in a region of
2 MB, or 32 MB once these were full, that is emptied as a whole. `node tools/rxfuzz.mjs` compares random patterns and inputs in the interpreter, in machine code, with pauses, and in Node.
A RegExp whose methods nobody has replaced (`rx_as_made`) goes the short way through `replace`, `split`, `match`, `matchAll` and `search`: no result objects, no properties looked up.
Whether that is so is a comparison of two shapes: `rx_pin` pins the methods and getters of `RegExp.prototype` once all are as they were made, and what changes one of them changes a shape.
`test`, `exec` and `match` of such a RegExp do not leave machine code at all (`jit_rx`): the shared code looks up the program in a table (`RxRoom.table`), enters its machine code with the
same block of words, and makes the array of captures. It writes nothing that a program could see until all that it needs is there, so it can give up at any moment before that, and
the call is then done by `b_regexp.blood` from the start. `groups` is made like the first one that Blood made for that program: its shape, and which capture goes where, are in the row of the table
(`rx_tell_groups`). `for…of` over `matchAll` asks the same code for each match (`jit_match_step`). All matches of a global search are found by one call (`RxRoom.every`), which writes their places to a list.
`replace` with a text and `split` have shared code of the same kind (`jit_found`), for strings and for RegExps as the thing to look for. `$1` and its kin in a replacement are taken apart once
(`template_of`), and what they stand for is copied from the subject without strings of its own.
`new RegExp(text)` with the constructor as it was made goes the way of literals, and finds its program in the same table.
What `RegExp.$1` shows is kept as places in the last string (`RxState.legacy`), and becomes text when somebody asks.
Library code never looks at what a program put on `RegExp.prototype`.
With the flags u and v, V8 also tries a pattern between the halves of a pair, where no character can be read, so that only assertions can hold there: `'ab𐐨c'.split(/\B/u)` cuts the pair. bode does
the same for patterns that look around and can match nothing (`RxProg.halves`). `split` with u and y goes from character to character and never stops in between (`rx_steps`), with v it does.

`--jitless` turns it off, as does `BODE_JIT=off`. `BODE_JIT=always` compiles everything at its first use, `count` makes code that pauses, and `log` prints
what is compiled and at the end which exits were taken most. `node tools/jitfuzz.mjs` runs random programs in these ways, also with `check`, and in Node, and compares.
A pattern in there only counts if its programs show a fault that is there: try a new one with a binary that has the fault. Patterns that cost much ask `TURN`, which gives each place ten turns of its own, `log` prints
all that it is given, and where a script says the name `eval`, much of what machine code believes about variables is off, so only one program in four does.
A place that leaves machine code each time gives right values, and only the time shows it: `node tools/exittest.mjs` counts the exits of some 280 small functions and compares them with `tests/exits/stays.txt`.
When a program goes wrong only with the JIT, `node tools/jitbisect.mjs -- program.js` finds the piece of code to blame: a number in
`BODE_JIT` is how many may be made. `map` prints address, length and function of each piece, for a profiler, and `ops` also where each
instruction begins: `tools/bench/apps.mjs --layers` reads both.

## The event loop

What waits is in chains of entries (`internal/queue`), not in lists: `push` on an empty list meets a setter or a read-only value that a program has put on an
index of `Array.prototype`. The same holds for all that runs without being asked for: ticks, immediates, rejections, arguments of events.

`lib/internal/loop.js` has the phases of libuv in its order. It waits with `poll()` for a single descriptor, and with more it lets the
kernel keep the list (`epoll`), which then tells only of those that are ready: idle connections cost nothing. It tells in the order in which they became
ready, and programs depend on that: whether a socket has ended or a file was read first decides whether a stream writes into a closed connection.
So what is watched again and again, as the event of the thread pool, stays in the list (`restFd`), as one that is added anew comes last, and so does a stream that is not read from for now, until the kernel tells of it. `watchFd` and
`unwatchFd` note what has to change, and the kernel is told before the next wait, except of descriptors that go away: it has to hear of these before they are closed.
A descriptor that epoll does not take, a file for one, sends all of them back to `poll()` as long as it is watched; they are then told in the order in which they
came. Messages of other processes come after streams and sockets (`last` 1: what a child wrote before it sent one is told first), then signals and the ends of
children and threads (`last` 2).

## Programs that hang

- **`vm.deadline`** is the time at which the program has to look up (`timeout` of `node:vm`, alarms of the library, samples of a profile). Calls and
  backward jumps look at it, and so do long matches of regular expressions and the queue of microtasks.
- **`--process-timeout`** first asks the program itself (`lib/internal/process/timeout.js`), which can say where it is and what keeps it alive. When it does
  not answer, because it is blocked in the system or in an addon, a native thread ends the process (`src/node_watchdog.blood`). That thread
  must not touch the Vm; it knows one block of C memory.

## Finding out where time and memory go

- **`--prof`** (`lib/internal/profile_log.js`) writes the samples of the profiler as a log in V8's format while the program runs, and
  `--prof-process` (`lib/internal/main/prof_process.js`) reports on such logs. Functions of bode have no address, so each gets a range that no code is in.
- **`BODE_HEAP=census`** (`heap_census.blood`) tells what lives at the end, before and after a full collection: objects by kind, their values, texts and code.
- **`BODE_HEAP=parts`** (`heap_report.blood`) says at the end what the memory of the process went to: objects, properties, texts, tables of keys, syntax trees, records of
  machine code. *Room* is what the tables have beyond that, most of which was never touched. It begins with what the system says: *own* is what counts for the limit of a container (no files, and machine code once, though it is mapped twice).
  **`BODE_HEAP=peak`** says the same after each collection that finds 5 % more than ever before, where *dead* is what that collection is about to free.
- **`tools/bench/memory.mjs`** measures programs and servers from outside: the most memory and that at the end, or ten seconds after a burst.
- **`--trace-promises`** is `lib/internal/trace_promises.js`, on top of the hooks for promises.

## Testing

- `tools/node_internals.mjs` lists the internal modules and bindings of Node that exist in bode as well. Tests that need others are not
  counted; `tools/nodetest.mjs --internals` runs just those. Look through them now and then: some are about behaviour all the same.

- `node tools/test262.mjs [dirs] [-v] [--failures] [--compare] [--save]` (Node 26). The runner
  prepends `assert.js`, `sta.js` and the includes, and runs sloppy and strict variants. Module
  tests run from their real path, with the harness as a separate script (`--prelude`); scripts
  using `import()` get their real path through `--script-path`.
- `tests/test262/passing.txt` is the committed baseline. Run `--compare` before committing an
  engine change, and refresh the baseline with `--save` when the pass count goes up.
- `node tools/suitetest.mjs [names]` runs the test suites of npm packages, as their authors run them, first with Node and then with bode, and prints each test whose result
  is not the same. `tests/suites/suites.mjs` lists the packages with version, commit and commands; `tests/suites/stays.txt` what differs and stays, with the reason. This is
  the code of others: it runs in bubblewrap, without the home folder, the environment and, but for the installation, the network. `--in NAME COMMAND` runs something in the tree of a package,
  with both programs. `--turns N` measures: each suite runs N times with each program in alternation, and the medians of the processor time are compared, in which neither waiting nor what else the machine does counts.
- `tests/suites/programs` holds programs of our own for the same runner: package managers, addons with binaries and from their sources, test tools, bundlers and runners of TypeScript,
  databases, servers of many protocols, whole applications. Each has a `package.json` and a `run.sh` that calls `t NAME COMMAND` for each thing it tries. What that prints is compared
  without times, ports and frames of the runtime (`normal` in the runner). `--printed` shows it: a program that fails in Node as well tests nothing.
- What is `off` in `suites.mjs` runs only by its name: it takes too long for each push, or ends differently from one run to the next in Node too.
- `node tools/doctest.mjs [PAGE | PAGE#N]` runs the 2,764 examples in Node's documentation (`doc/api`, fetched with its tests; none of it is in this repository) with Node and with bode, in bubblewrap
  and without the network: names like example.org lead to a server in there. Output, exit code, files and what a server that listens answers are compared. `tests/docs/stays.txt` has what differs and stays, with the reason.
- `tests/smoke/*_as_node.js` hold what programs see where Node's own tests do not look: texts and places of errors, options, files, the REPL, Intl. They pass in Node as well.
- `tests/smoke/*.js` holds quick hand-written checks (`servers.js` compares the short ways of servers and async code: Node prints the same line); `tests/smoke/modules/main.mjs` covers modules.

## Blood details that are easy to get wrong

- `node tools/bloodtest.mjs` tries most of this, and what `src/` works around, against the Blood of `mise.toml` in about 20 seconds. Run it with a
  new version of Blood (`--blood PATH`): a line that begins with `!` names what has changed, and the place in bode that it is about.
- No imports: use full dot paths. `let` bindings are mutable. Don't use `/* */` comments, and
  `test` is a keyword.
- Parameters are read borrows unless marked `mut`/`move`, and the call site must repeat it:
  `f(mut vm, move ast)`.
- No `std.mem.Arena`, nor `std.ffi.CStr` for texts that are made at run time, which needs one: the first arena takes 16 GB of the address space, which the system
  writes into every dump of the memory from then on, and each one costs system calls. `ended`, `for_c` (`src/node_sys.blood`) and `c_copy` make texts for C.
- Every fallible call needs `?`, even in tail position. `try expr` yields a `Result`, and both
  `r?` and `match r { .Err(e) => fail e }` work on it. Use `try { ... } catch { E { .. } => ... }`.
- `Vec.pop`/`insert`/`remove` fail with `NotFound`. Write `v.pop() ?? default`,
  `let _ = try v.insert(..)`, or `v.truncate(v.len() - 1)`.
- There is no `if let`. Write `if x is .P(v) { }` or `let .P(v) = x else { ... }`.
- A bare `.Undef` in an `if/else` expression with no expected type needs `Value.Undef`.
- Untyped float literals need a suffix (`1e21f64`) or an annotation.
- `Vec.slice(a, b)` returns a new `Vec`. On a `[T]` view, use `xs[a..b]`. To get bytes from a
  `str`, write `let b: [u8] = s`.
- Map `get_view` returns a view, so call `.to_owned()`. Views can't escape a function.
- There is no `as`: use `.to_u64()`, `.to_f64()`, `cast_signed()`, `wrapping_mul()`. Integer
  overflow traps.
- To mutate an enum payload in a Vec element, use `std.mem.replace(mut vm.objs[i].kind, Kind.Ordinary)`
  and then `match move k`. Alternatively, reassign the whole `Kind` value.
- Closures are second-class: `m.for_each { k, v => ... }`. Parenthesized parameters need `-> R`.
- A function that uses a service directly or transitively must declare `needs { Io }`.
- `needs { Units }` is for functions that read strings and nothing else. `std.Unsafe` can only be provided in `main`, tests and exports.
- A local vector is dropped after its last use, not at the end of its scope. Who holds an address in it has to use the vector once more afterwards.
- When `blood check` or `blood build` suddenly takes minutes, its cache for this checkout (in `~/.cache/blood`) may be damaged, for example after a check that was
  killed: `--slot NAME` begins another one, and tells whether that was it.
