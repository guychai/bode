# Large programs: where the time goes

Taken on 2026-12-28 on a virtual machine with 4 processors that others used too, so times are CPU time and the least of several runs.
Node is 26. `tsc` checks a small project, `tsc-big` compiles the source of rxjs, `css` is sass, postcss and others together, `misc` a
handful of small libraries, the ones with `-big` work on the source of a large file.

## Against Node, 2026-12-30

`main` at 54e8c343 against Node 26.15.1 on machines of GitHub that did nothing else (run 52854530727, `tools/bench/programs.mjs`): seconds of CPU time and of elapsed time, the least of 7 or 9 rounds
taken in turns. bode works on one thread; V8 collects and compiles on others, so its elapsed time is shorter than its CPU time. The programs ran on several machines: compare within a row, not between rows.

| Program | CPU, Node | CPU, bode | | Elapsed, Node | Elapsed, bode | |
|---|---|---|---|---|---|---|
| ESLint on large files | 1.95 | 1.19 | 0.61 | 0.98 | 1.19 | 1.2 |
| tsc, one file | 1.19 | 0.80 | 0.65 | 0.56 | 0.80 | 1.4 |
| Babel on large files | 1.39 | 0.89 | 0.65 | 0.73 | 0.90 | 1.2 |
| Zod, RxJS and others | 0.79 | 0.57 | 0.72 | 0.66 | 0.57 | 0.9 |
| a server and its client | 3.52 | 2.75 | 0.78 | 2.07 | 2.52 | 1.2 |
| Prettier on large files | 1.60 | 1.24 | 0.81 | 0.77 | 1.24 | 1.6 |
| Jest | 0.44 | 0.37 | 0.83 | 0.36 | 0.37 | 1.0 |
| webpack | 2.09 | 1.79 | 0.85 | 1.10 | 1.70 | 1.5 |
| PostCSS and others | 0.72 | 0.62 | 0.86 | 0.53 | 0.62 | 1.2 |
| jsdom | 0.76 | 0.66 | 0.88 | 0.63 | 0.66 | 1.0 |
| tsc, large | 3.05 | 2.95 | 0.97 | 1.56 | 2.95 | 1.9 |

The columns without a name are bode's time over Node's: for CPU time from the medians, so not quite what the seconds give, for elapsed time from the seconds. What follows was measured earlier.

| Program | bode s | Node s | ratio | bode MB | Node MB |
|---|---|---|---|---|---|
| tsc | 2.14 | 1.46 | 1.47 | 349 | 222 |
| tsc-big | 5.42 | 3.72 | 1.46 | 644 | 289 |
| jsdom | 1.45 | 0.92 | 1.58 | 229 | 159 |
| css | 1.87 | 1.08 | 1.73 | 240 | 149 |
| misc | 1.33 | 0.82 | 1.62 | | |
| webpack | 5.57 | 3.02 | 1.84 | 290 | 248 |
| eslint-big | 2.53 | 2.01 | 1.26 | 418 | 226 |
| prettier-big | 2.76 | 1.50 | 1.84 | 202 | 188 |
| babel-big | 1.99 | 1.42 | 1.40 | 230 | 215 |
| jest | 0.78 | 0.63 | 1.24 | | |

These figures are of the state before this work, and bode and Node were not measured in turns. Do that: on a machine that others use too, the same program
takes half as long again from one minute to the next.

## What was done

- **Exits, branches and fallbacks of machine code are made when they are first taken** (see "The JIT" in `ARCHITECTURE.md`). It needs memory for code that is mapped twice (at first: memory keys of the processor).
- **Machine code stays when the collector frees a function or scope that it knows.** Each collection used to throw all of it away.
- **Functions that the interpreter called return to it** without a step.
- **The parser** reads names, strings, comments and spaces in one go, and a token it looked ahead at only once.
- **In machine code now**: named properties of arrays, `push` of several values, `charAt`, names on strings where values of many kinds arrive.

CPU time and elapsed time in seconds, and memory, each the least of 2 to 14 runs taken in turns with load 4 to 8. *Before* is `main` with the heap of 2026-12-28.

| Program | before | now | Node | now / Node | elapsed now | elapsed Node | MB now | MB Node |
|---|---|---|---|---|---|---|---|---|
| tsc | 1.32 | 1.34 | 1.42 | 0.94 | 1.35 | 0.94 | 333 | 218 |
| tsc-big | 4.04 | 3.22 | 3.51 | 0.92 | 3.24 | 1.97 | 619 | 281 |
| eslint-big | 1.92 | 1.78 | 1.89 | 0.94 | 1.81 | 1.25 | 416 | 224 |
| prettier-big | 1.99 | 1.54 | 1.52 | 1.01 | 1.55 | 0.96 | 188 | 188 |
| babel-big | 1.48 | 1.38 | 1.35 | 1.02 | 1.44 | 0.90 | 323 | 211 |
| jsdom | 1.15 | 1.13 | 0.86 | 1.31 | 1.13 | 0.75 | 224 | 150 |
| css | 1.37 | 1.52 | 1.05 | 1.45 | 1.62 | 1.01 | 244 | 148 |
| misc | 0.93 | 1.00 | 0.81 | 1.23 | 1.04 | 0.68 | 162 | 126 |
| webpack | 3.99 | 3.75 | 2.78 | 1.35 | 3.53 | 1.63 | 311 | 256 |
| jest | 0.68 | 0.65 | 0.66 | 0.98 | 0.84 | 0.68 | 148 | 127 |
| vitest | 0.65 | 0.66 | 0.58 | 1.14 | 0.66 | 0.49 | 166 | 115 |
| rollup | 0.24 | 0.24 | 0.20 | 1.20 | 0.28 | 0.22 | 81 | 80 |

These are few runs each. With 14 pairs css takes 2 % less than before (12 % by the median), misc 10 % (8 %); with 12 pairs jsdom 6 % (9 %), and vitest and rollup are within
what differs from run to run.

## The second round

- **The parser** is 1.45 times as fast: names, spaces and comments in one go, keywords by number, and most functions are compiled without a second
  look at their insides (`names_below`, `is_once`).
- **Loading modules**: the text of a file goes from hand to hand instead of being copied, and is given up after compiling.
- **Global variables** assigned at the top level of scripts and `eval` workers stay in machine code. Each pass left it before.
- **Setters** run in the loop of the interpreter instead of entering the engine anew: recursion through them is 15 times faster and needs no native stack.
- **Deleting** from objects with many properties leaves gaps, so that it takes the same time however many there are (it was quadratic).
- **Memory**: exits of machine code are written down in half the room, a syntax node takes 24 bytes instead of 32, trees and names of functions that wait give back what they
  were not grown into, and tables of keys count for the collector.
- **Texts**: characters of two units in `for...of`, `codePointAt`, `fromCharCode` and `fromCodePoint` in machine code. An array of one text turned into a text is that text, and longer
  ones are written once. A few looks into a very long joined text do not put it together.
- **`Array.prototype.fill`** of a plain array makes its room at once: `new Array(1e6).fill(0)` takes 1 ms instead of 120.
- **A limit on the memory of the process** (`ulimit -d`, `-v`) lets the collector run in time, instead of only that of the heap.

CPU time and elapsed time in seconds, and memory, each the least of 6 runs taken in turns with load 3 to 5. *Before* is `main` at the start of this round, *now* this
work with promises, streams and threads (`feat/jobs`, `feat/threads`), which take 3 to 4 % more memory in tsc. The parser and the modules bring little to the
programs that run for long: there the times of one build differ by more from run to run than the builds do (tsc-big: 3.1 to 3.9 s).

| Program | before | now | Node | now / Node | elapsed now | elapsed Node | MB before | MB now | MB Node |
|---|---|---|---|---|---|---|---|---|---|
| tsc | 1.18 | 1.17 | 1.24 | 0.94 | 1.17 | 0.60 | 330 | 318 | 210 |
| tsc-big | 3.08 | 3.14 | 3.31 | 0.95 | 3.16 | 1.66 | 616 | 599 | 279 |
| eslint-big | 1.31 | 1.25 | 1.75 | 0.71 | 1.26 | 0.96 | 417 | 401 | 219 |
| prettier-big | 1.31 | 1.22 | 1.36 | 0.90 | 1.23 | 0.69 | 186 | 182 | 186 |
| babel-big | 1.01 | 0.97 | 1.30 | 0.75 | 0.97 | 0.69 | 322 | 301 | 207 |
| jsdom | 0.83 | 0.77 | 0.75 | 1.03 | 0.77 | 0.60 | 223 | 205 | 147 |
| css | 1.04 | 0.95 | 0.85 | 1.12 | 0.96 | 0.63 | 236 | 227 | 149 |
| misc | 0.74 | 0.63 | 0.67 | 0.94 | 0.64 | 0.55 | 160 | 152 | 126 |
| webpack | 3.04 | 2.76 | 2.63 | 1.05 | 2.52 | 1.44 | 313 | 274 | 238 |
| jest | 0.48 | 0.44 | 0.54 | 0.81 | 0.55 | 0.49 | 147 | 137 | 126 |
| vitest | 0.57 | 0.48 | 0.46 | 1.04 | 0.47 | 0.36 | 164 | 161 | 115 |
| rollup | 0.17 | 0.17 | 0.15 | 1.13 | 0.17 | 0.14 | 79 | 80 | 80 |

## The third round: values of 8 bytes in objects

What the heap of tsc-big (597 MB, Node 279) consists of at its end, by `BODE_HEAP=parts`: objects 239 MB (139 of them dead), their properties from the fourth on 86, exits of
machine code 66 (now packed: 20 bytes instead of 150), syntax trees 30 (now let go), tables of Maps and Sets 14, texts 13 (one byte per character would save 6), bytecode 7. So the layout of
objects is what is left, and texts and bytecode are not worth a change.

- A value takes 16 bytes on the stack, in frames and in Maps, as before: machine code tests tags there, and registers hold numbers without one. In an object (`vals`, and `elems` for elements
  and further properties) it is a `Cell` of 8 bytes: a double is itself; everything else has `0xFFF90000 | tag` in its upper half, which no canonical NaN has, and the payload in the
  lower half.
- NaN is made canonical wherever a double comes from outside (typed arrays, `DataView`, addons, WebAssembly, copied messages): otherwise a script could make a reference out of a number.
- An object takes 96 bytes instead of 128: three cells near (24), the kind (32, which needs smaller closures, iterators, promises, buffers and views), the list (24), the header (16).

What it brought, against `main` without it, with packed exits and trees let go on both sides. The machine was busy, so CPU time is the mean of the differences between runs that took turns, with its standard error,
and beside it what `main` differs from itself by.

| Program | MB before | MB now | MB Node | CPU time | `main` against itself |
|---|---|---|---|---|---|
| tsc | 301 | 253 | 223 | -2.1 ± 1.3 % | -5.7 ± 1.6 % |
| tsc-big | 560 | 462 | 280 | -1.6 ± 2.5 % | -1.8 ± 3.0 % |
| css | 199 | 180 | 147 | -3.6 ± 2.8 % | -1.1 ± 1.1 % |
| eslint-big | 404 | 327 | 223 | | |
| babel-big | 293 | 253 | 208 | | |
| prettier-big | 173 | 153 | 189 | | |
| webpack | 389 | 376 | 240 | | |
| jsdom | 192 | 181 | 157 | | |
| misc | 145 | 143 | 126 | | |

So it costs no CPU time that can be measured. Small programs that allocate gain most: `push` takes 32 % less, sorting numbers 24 %, `new` of three doubles 10 %. Products of matrices, n-body, FFT and the like take as long as before; following
a chain of objects takes 8 % longer (0.15 ns for each) and adding up a Float64Array 4 %. `for...of` over `entries()` went from 17.8 to 9.7 ns (Node 7.6).

- **Integers are doubles**: machine code first wrote them in a form of their own, and loaded an element as an integer if the last one was. With whole and other numbers in one list both mispredict a branch
  each time, and a product of matrices took 3.2 times as long. Programs that only count did not show it, and no suite did.
- **Trees that are let go** cost css 1.4 ± 0.3 % CPU time for 15 % less memory, since 388 functions of one script are parsed again; in tsc it is 45, and nothing can be measured. Letting go only of trees whose functions
  were hardly called since the last collection did not change that.
- **Names in stacks**: which function made a prototype without a `constructor` is remembered (`Vm.owner_of`), instead of looking through all functions for each error: 14.5 us instead of 53.7 with 20,000 functions.
- **Tried and dropped**: a collector that runs at 100 or 150 % growth (10 to 15 % less memory for 5 to 17 % more CPU time), and overwriting what functions that are over left on the stack before
  a collection: up to three long texts that nobody holds stay alive as before (peak 119 MB against 121).
- **css and rollup**: reading files is waiting for the disk, not CPU time. The rest is flat: half of rollup is the parser and the bytecode compiler, with nothing in it over 8 %.

## The fourth round: shapes for all that is made again and again

tsc gives its arrays of nodes four names and more (`pos`, `end`, `hasTrailingComma`, `transformFlags`): each became a dictionary of its own. terser makes its classes in a function, freezes and seals objects in
constructors, and asks `hasOwnProperty`. All of these share shapes now, and are done in machine code. Of 65,000 shapes in tsc-big 14,000 are left, and of 1.7 million ways out of machine code 0.7.

CPU time in seconds, the least of 4 runs taken in turns, *before* being `main` with everything else that this has.

| Program | before | now | Node | MB before | MB now | MB Node |
|---|---|---|---|---|---|---|
| terser on lodash | 6.28 | 2.73 | 2.09 | | | |
| tsc | 1.80 | 1.48 | 1.56 | 297 | 289 | 219 |
| tsc-big | 4.54 | 4.18 | 3.71 | 505 | 502 | 279 |
| webpack | 3.62 | 3.47 | 3.00 | 351 | 351 | 239 |
| babel-big | 1.48 | 1.38 | 1.60 | 283 | 286 | 209 |
| eslint-big, prettier-big, jsdom, jest, vitest | | as before | | | | |

| Small programs, ns | before | now | Node |
|---|---|---|---|
| an array gets four names | 929 | 57 | 48 |
| one of these is read, written | 136, 196 | 4, 3 | 3, 3 |
| `new` of a class made anew, of one that extends another, of one that extends two | 130, 231, 309 | 42, 48, 97 | 34, 51, 67 |
| the same with `new X(...args)` | 183 | 86 | 48 |
| `hasOwnProperty`: a name that is not there | 130 | 10 | 11 |
| `new Map()`, `new Set()` | 136, 116 | 50, 54 | 31, 29 |
| `getOwnPropertyDescriptor` | 239 | 145 | 31 |
| `bind` | 200 | 20 | 8 |

| Programs with many strings | before | now | Node |
|---|---|---|---|
| beside a million live: `slice`, `split`, `exec`, ns | 136, 596, 479 | 81, 296, 309 | 14, 47, 86 |
| the same: memory | 416 MB | 207 MB | 172 MB |
| the same: a collection, and the longest stop between two, ms | 4.0, 4.9 | 3.5, 0.2 | |
| a table of 120,000 rows from CSV, changed and written | 214 MB | 166 MB | 162 MB |
| answers kept by the paths of parsed JSON | 170 MB | 108 MB | 115 MB |

## The test suite of immutable

Its tests run in contexts of `node:vm`, one for each file, and a third of them in child processes that build the library with rollup and TypeScript. Machine code for programs in contexts made the
difference here. Elapsed seconds for the whole suite in one process of jest (`-i`), all three programs in turns on one machine, twice where there are two figures. Measured on GitHub on 2026-12-29
(run 52625244119); *before* is build 22fc4ac8, *now* ae6900f4.

| Machine | Node | before | now |
|---|---|---|---|
| EPYC 9V45 | 35 | 158 | 82 to 88 |
| EPYC 9V74 | 44 | 204 to 207 | 107 |
| another EPYC 9V74 | 45 | 199 to 209 | 106 to 109 |
| EPYC 7763 | 56 | 261 to 267 | 133 |

On the first of them 46 of the 53 seconds that are left are in the five files that start rollup, where TypeScript checks the types of 1253 files.

## Memory: what programs take, and what they consist of

The most memory of programs and servers, and that at the end (servers: ten seconds after a burst), in MB, by `tools/bench/memory.mjs` (2026-12-31, run 52905828112, medians of three). *Own* is what counts for
the limit of a container: no files, and machine code once, though it is mapped twice. *Before* is without what is told below.

| Own memory, MB | most: before | now | Node | at the end: before | now | Node |
|---|---|---|---|---|---|---|
| start | 5 | 5 | 10 | 5 | 5 | 10 |
| load jsdom | 104 | 97 | 63 | 104 | 97 | 63 |
| load typescript | 88 | 89 | 51 | 88 | 89 | 51 |
| load eslint | 33 | 33 | 23 | 33 | 33 | 23 |
| load babel | 58 | 55 | 46 | 58 | 55 | 46 |
| jsdom | 123 | 117 | 89 | 123 | 117 | 88 |
| webpack | 291 | 269 | 233 | 131 | 122 | 203 |
| css | 148 | 144 | 88 | 148 | 144 | 88 |
| misc | 96 | 93 | 75 | 96 | 93 | 75 |
| jest | 96 | 94 | 72 | 96 | 94 | 72 |
| tsc | 226 | 221 | 171 | 218 | 215 | 171 |
| large eslint | 303 | 309 | 204 | 303 | 309 | 203 |
| large prettier | 189 | 193 | 170 | 189 | 193 | 158 |
| large babel | 211 | 211 | 173 | 211 | 211 | 171 |
| large tsc | 477 | 482 | 271 | 477 | 482 | 271 |
| large serve | 100 | 99 | 158 | 100 | 99 | 158 |
| server hello | 76 | 76 | 47 | 76 | 52 | 47 |
| server head | 76 | 75 | 46 | 76 | 51 | 46 |
| server json | 85 | 84 | 48 | 85 | 54 | 48 |
| server parts | 75 | 75 | 46 | 75 | 52 | 46 |
| server page | 76 | 76 | 44 | 76 | 52 | 44 |
| server file | 78 | 77 | 115 | 78 | 55 | 107 |
| server proxy | 83 | 83 | 46 | 83 | 62 | 46 |
| server fetch | 88 | 87 | 162 | 88 | 72 | 162 |
| server express | 78 | 77 | 52 | 78 | 55 | 52 |
| server fastify | 77 | 77 | 51 | 77 | 53 | 51 |
| server, all kinds | 114 | 115 | 166 | 114 | 94 | 166 |

The whole RSS is about level with Node's (Node has 1.03 times as much in the programs and 1.16 in the servers), since some 40 MB of Node's are its own file.

What it consists of at the end, by `BODE_HEAP=parts`, in MB. The rest is mostly what `malloc` has free in between (14 to 25) and parts of large pages:

| | own | objects (of these dead) | properties, elements, scopes | texts | machine code and its tables | bytecode, functions, positions, notes | sources, trees, names of scripts | Maps, buffers |
|---|---|---|---|---|---|---|---|---|
| large tsc | 478 | 220 (124) | 61 | 38 | 93 | 21 | 23 | 15 |
| tsc | 227 | 68 (0) | 36 | 31 | 20 | 13 | 15 | 20 |
| css | 144 | 19 (5) | 4 | 23 | 4 | 28 | 31 | 2 |
| jsdom | 130 | 9 (0) | 2 | 17 | 10 | 23 | 40 | 1 |

- **What helped**: a collection at rest (three tenths less for servers), notes for debuggers as packed bytes, and tables of names that go when nothing is parsed any more. Containers close to their limit got faster rather than smaller. See "At rest" and
  "The limit of the heap" in `ARCHITECTURE.md`.
- **Tried and dropped**: properties that grow by the next size of block instead of twice (2 % less memory in tsc for 1 % more time), and shorter longest steps between collections (`LONGEST_STEP`: no difference).
- **Written down and not built**, as each brings less than 3 % or so: positions of instructions as differences (3 MB in jsdom), smaller blocks for short texts (4 to 6 MB in css and tsc), and
  `malloc_trim` while a program works (2 to 9 MB).
- **What is left is the size of an object**, 96 bytes: large tsc keeps a million of them, most with 13 to 64 values in a list beside them, where V8 needs 24 bytes and 8 for each property. A slot of 64 bytes, or
  properties in one piece with the object, should save 10 to 20 % there (an estimate, not measured), and touches all of the JIT.

## How far the heap may grow: measured, and left as it is

A collection is due after as many new objects as two times what lives (`Vm.gc`). TypeScript checking the types of immutable (`tsc -p` on 1253 files) takes 1.9 GB with that and Node 0.7, so
less was tried from 700,000 living objects on. Change of CPU time and of the most memory, means of three runs in turns on each of three machines of GitHub (2026-12-29, run 52635302609, build
417e2de0 with the trial):

| Next collection after | Xeon 8370C | EPYC 9V74 | Xeon 8573C |
|---|---|---|---|
| 2 times what lives, as it is | 15.3 s, 1.93 GB | 16.0 s, 1.93 GB | 13.7 s, 1.95 GB |
| 1.5 | +1 %, -143 MB | +1 %, -141 MB | +2 %, -166 MB |
| 1 | +2 %, -349 MB | +6 %, -342 MB | +6 %, -290 MB |
| 0.7 | +7 %, -444 MB | +14 %, -386 MB | +7 %, -468 MB |
| 0.5 | +14 %, -483 MB | +19 %, -437 MB | +14 %, -537 MB |
| Node | 12.3 s, 0.72 GB | 12.6 s, 0.73 GB | 11.3 s, 0.71 GB |

Even the last step leaves 1.4 GB: most of the memory is not garbage, and more collections cost more than they save in misses of the cache. What helps is that less lives, or that it takes less room.
An object takes 96 bytes here, whatever it has, with room for three properties, and a list outside for more or for elements; in V8 it is 24 and 8 for each property. With 3.3 million living objects
of 9.5 million places that is 914 MB. The notes about machine code are another 130 MB, for 53 MB of code; before they were packed (`jit_pack.blood`) it was 367 MB.

The same for programs and with all sizes of heaps (2026-12-31, on one machine each, medians of three to five runs, run 52901995572): change of CPU time and of the most memory against 2 times.

| Next collection after | tsc | large eslint | large prettier | large babel | large tsc | large serve | webpack | css |
|---|---|---|---|---|---|---|---|---|
| 1.5 | +2.9 %, -2 % | +2.4 %, -1 % | -1.0 %, -25 % | +2.2 %, -15 % | -2.0 %, -9 % | -0.7 %, +1 % | +1.2 %, +2 % | -0.7 %, -3 % |
| 1 | +5.8 %, -4 % | +4.9 %, -4 % | +3.1 %, -34 % | +3.5 %, -6 % | +1.6 %, -14 % | -1.1 %, +2 % | -0.3 %, +3 % | -1.0 %, -3 % |
| 0.7 | +2.9 %, -5 % | +8.8 %, -1 % | +3.1 %, -36 % | +7.9 %, -17 % | +6.8 %, -19 % | -2.7 %, +2 % | +2.2 %, +2 % | -0.8 %, -3 % |

(Large prettier takes 200 to 260 MB by where a collection falls: the same binary twice differed by 12 %.) So it stays at 2, but for a program in a container that would not have enough otherwise: see "The limit of the
heap" in `ARCHITECTURE.md`.

## Other threads: counted, and not built for machine code

What the main thread's time goes to, and what a helper could take from it at most (2026-12-30, `wip/shares`). Times by the clock in seconds, each the least of several runs (run
52869600117). Shares of bode's main thread in %, from samples every 250 µs by the clock, eight rounds (run 52876268244, other machines).

| Program | Node | CPU beyond its clock | Node, one thread | bode | machine code | marking | freeing, rest of collections | parser, byte code | system calls, memory | the program, all else | without machine code |
|---|---|---|---|---|---|---|---|---|---|---|---|
| load typescript | 0.17 | 0.00 | 0.18 | 0.19 | 1 | 1 | 2 | 77 | 5 | 14 | 0.19 |
| load babel | 0.18 | 0.05 | 0.21 | 0.18 | 11 | 1 | 2 | 32 | 5 | 50 | 0.16 |
| load jsdom | 0.44 | 0.10 | 0.54 | 0.47 | 11 | 2 | 3 | 42 | 4 | 39 | 0.42 |
| load eslint | 0.10 | 0.01 | 0.12 | 0.10 | 4 | 1 | 2 | 44 | 5 | 44 | 0.10 |
| jsdom | 0.63 | 0.13 | 0.75 | 0.62 | 10 | 2 | 3 | 45 | 3 | 36 | 0.56 |
| css | 0.83 | 0.22 | 0.92 | 0.83 | 13 | 2 | 4 | 34 | 3 | 44 | 0.72 |
| misc | 0.55 | 0.13 | 0.62 | 0.47 | 7 | 1 | 3 | 34 | 5 | 49 | 0.44 |
| jest | 0.45 | 0.10 | 0.58 | 0.45 | 9 | 2 | 4 | 37 | 3 | 46 | 0.41 |
| tsc | 0.72 | 0.77 | 1.14 | 0.96 | 17 | 4 | 2 | 12 | 2 | 63 | 0.80 |
| large eslint | 0.98 | 0.97 | 1.45 | 1.21 | 20 | 4 | 3 | 8 | 1 | 64 | 0.97 |
| large babel | 0.75 | 0.66 | 1.19 | 0.89 | 17 | 5 | 2 | 9 | 2 | 64 | 0.74 |
| large prettier | 1.03 | 1.03 | 1.56 | 1.66 | 15 | 7 | 2 | 3 | 1 | 72 | 1.42 |
| large tsc | 1.87 | 1.82 | 2.95 | 3.55 | 22 | 6 | 2 | 7 | 1 | 62 | 2.76 |
| large serve | 4.90 | 1.90 | 6.10 | 4.81 | 11 | 4 | 7 | 3 | 17 | 59 | 4.30 |
| webpack | 1.55 | 1.35 | 2.08 | 2.35 | | | | | | | |

- **Node on one thread** (`--single-threaded`) is what bode's work compares with. bode is slower than that in large tsc, webpack, large prettier and the loading of TypeScript only. The rest of
  the difference by the clock is what V8 does on other threads.
- **webpack** waits for terser in a worker for 73 % of its time, so its shares say nothing. With terser on the main thread both take the same CPU time.
- **The last column is a bound**, not a promise. Large tsc makes some 54,000 pieces of machine code, half of them in 11 µs or less by `BODE_JIT=time`, whose own clocks are more than 2 µs of that, and
  most are ways that are made when they are first taken. To wake a thread costs about as much (an estimate). Whole functions and loops, which are large enough to be handed over, are 11 % of
  that time, 2 to 3 % of the clock; with the pieces that are made after repeated exits it would be 8 %, before the copy of all that the compiler reads in the heap and the slower interpreter
  meanwhile. So it was not built.
- **The same work for each small way** is small only where the way is. 20,000 functions with a branch that is taken once, late, cost 2.4 µs for each way, all in all. Such a way calls `malloc` never and
  copies 13 KB, of which `Jc`, 3.3 KB that move three times, is the most; all copying is 8 % of it. The rest is misses of the cache (the byte code that is translated, the memory that is written to) and
  many small steps. Those of large tsc are larger: 29,156 took 500 ms, 17 µs each, clocks included (run 52890645733). See the next section.
- **Freeing in large serve**: 5 to 6 %, of which the sweep of texts and `free` of libc are the largest parts with 1 to 2 % each. What looked like twice as much were `read` and `write`, taken for
  what an old address on the stack said.
- **Waking the pool's threads**, 4 % of the main thread in large serve: each job wakes one, since the threads sleep again before the next job comes. Calling only the first and having each call the
  next while there is work saved the main thread 10 to 30 % for most groups of small jobs (`stat`, `randomBytes`), but nothing in large serve, and a server that sends files got 1 to 8 % slower on
  six machines out of six, also where both were built without a profile. Dropped; why it is slower was not found out.
- **The way to a native function**: `reverse` of an array with one element takes 36 ns, Node 10. Counted with a debugger, one round of such a loop is 644 instructions: 110 are the loop and the call around
  it, 80 leave machine code and come back, 181 are `jit_through` (which function, may it be called here, its entry in `vm.natives`, realm, result, handles, the collector, whether the code to go back
  to still stands), 61 find the function by its number, and 207 are `reverse`. A call without leaving machine code could save 150 to 200 (an estimate). But `jit_through` and `call_native` are at
  most 0.5 % of the main thread in each of the 16 programs measured (serve and loading babel 0.5, large babel 0.4, css, prettier and tsc 0.3), so half of it would bring 0.25 %.
- **Marking**: less than 3 % of tsc, see "One thread marks" in ARCHITECTURE.md. **Parsing ahead**: see there too; it cost more CPU time than it saved by the clock.

## Large tsc: the two main threads side by side

The program that is furthest from Node by the clock. Milliseconds of the main thread, from samples every 250 µs by the clock in five runs of each, laid over the least time of seven (`tools/count/against.mjs`
in `wip/shares`, run 52889374479, two machines). What Node does on other threads is not in it. The kinds are told apart by names on the stack, so a few per cent may be in the wrong row.

| | Node | bode | more | Node, slower machine | bode, slower machine | more |
|---|---|---|---|---|---|---|
| Running the program | 820 | 1341 | 521 | 1346 | 2199 | 853 |
| Making machine code | 49 | 555 | 506 | 71 | 829 | 758 |
| Collections | 114 | 205 | 91 | 147 | 221 | 74 |
| Parser, byte code | 208 | 174 | -34 | 327 | 263 | -64 |
| Threads, files, all else | 82 | 118 | 36 | 106 | 179 | 73 |
| All | 1270 | 2390 | 1120 | 2000 | 3690 | 1690 |

- **Running the program**, on the faster machine: bode's is machine code of functions 715, the interpreter with the steps out of machine code 377, shared machine code 237, native functions 12. Node's is
  machine code of functions 332, built-in pieces for properties 196, for calls 135, others 62, its runtime in C++ 89, its interpreter 6. In bode no function has more than 34 ms, no shared piece more than 51 (reading
  properties).
- **Making machine code** is the largest difference that has one cause: V8 does it on other threads. In bode it is flat: the largest are copying with 26 ms, `jit_keep_stubs` with 24 and `Jc.stub` with 18, about 1 % of the
  time each. Of 55,063 pieces 29,156 are ways that are made when they are first taken (57 % of the time), 12,975 are made after repeated exits (30 %), 1,878 are whole functions (7 %), 10,942 exits (5 %).
- **Making a way only after it was taken some times**, with the interpreter until then, was counted instead of built. Of the ways 9 % run once only, 23 % at most 5 times, 31 % at most 10 times, half more
  than 50 times, and their shares of the time are the same. So ten times would save at most 32 % of about 317 ms (their share of the 555), 100 of 2390 or 4 %, but the interpreter would have to do about 235,000 runs in place of machine code. For a gain of 3 % each
  of these could cost no more than 0.12 µs, leaving machine code and coming back included; with a limit of 5 or 100 runs it is less still. The rest of a function takes longer than that in the
  interpreter (an estimate, it was not measured here). Of large babel, eslint, prettier and serve 26 to 33 % of the ways run at most 10 times, so they are no better.

That left no single change above 3 % in how a piece is made. There was one in which pieces are made; it is the next section.

## Which code is made, and how often

Counted in `wip/shares` (`tools/count/pieces.mjs`, `sweep.mjs`; run 52894284303). Large tsc translates 572,000 instructions of byte code, of 117,000 places: each 4.9 times. In babel it is 4.2, in eslint 4.4 and in
webpack 3.3 times. More than half are in functions that are a part of others, as each copy is translated for itself; within one copy an instruction is translated 1.4 times. Of what the ways translate
63 % ever run, 88 % of their first eight instructions and 30 % of those after 64.

- **Functions grew for the calls of others.** 64 counts were shared by all functions, and whoever came when one was at its end was compiled anew, with up to 12,000 instructions of what it calls. In a program that
  calls thousands of functions the counts run out all the time. Each function counts for itself now, and to 300,000 instead of 100,000: in large tsc 40 functions grew before and 18 did with counts of their own and the old limit, and each cost 7 ms.
  Large tsc takes 5.4 % less time, small tsc 4.5, webpack 3.4, prettier 1.8, eslint 0.8, babel, serve and all that is smaller the same (run 52904231281, 11 to 13 rounds in turns, both with the profile); tsc and webpack need 3 to 5 % less memory. With 1,000,000 calls streams and events stay slow for the first
  tenths of a second and longer, and no large program gains more.
- **Pieces after exits taken several times** are 30 % of the time. By reason: something the interpreter has to do in a function without a frame 43 to 52 % (`JR_SLOW`), another shape 22 to 43 %, another type 11 to 14 %, not enough known 3 to 11 %;
  ranges and holes next to nothing. In tsc a third of the time goes to the second and later pieces for a place in the same function. That is 2 % of the program, so not all of them together are worth 3 %. A read of a
  property makes two pieces before it asks the table that all share; asking after the first saves tsc 1.6 % and costs babel 1.2 %: left as it is.
- **Why a way of tsc takes 16 µs and one of 20,000 small functions 2.3**: the latter translates nothing, it finds the code it leads to. The former translates 16 instructions and prepares 7 exits. Fitted over 44,000 pieces: 8 µs for a piece,
  0.4 for each instruction, 0.6 for each exit, 0.5 for 100 bytes. A page fault takes 1.8 µs, and all of them 17 ms of 836, 2 %.
- **Other limits** make no difference beyond chance in five large programs, with eleven rounds in turns: fewer versions where paths meet (2 or 1 for 3), none beyond that in loops, 4,000 instructions of other functions instead of 12,000,
  exits that get a piece after 4 or 12 times instead of 6.

## Shorter ways: counted, and not built

Would it save anything to stop translating a way after some instructions, and to go on where that is reached? Simulated on what was translated, with a mark for each instruction that ran (`tools/count/short.mjs` of
`wip/shares`, runs 52912614003 and 52914208552), at 8 µs for a piece and 0.8 for an instruction with its exits. In part of the time that all pieces take:

| | tsc | babel | eslint | webpack | prettier |
|---|---|---|---|---|---|
| Nothing that never ran, known beforehand | 17 % | 18 | 17 | 20 | 16 |
| A stop every 16 instructions | -3 to 1 | -9 to -1 | -9 to 1 | -9 to -2 | -9 to -3 |
| Every 32 | 3 to 5 | 2 to 6 | 2 to 6 | 2 to 6 | 1 to 4 |
| Every 48 | 4 to 5 | 4 to 6 | 4 to 7 | 5 to 8 | 2 to 4 |

- That is 1 % of tsc at best, as pieces are a quarter of its time.
- **Not at forks either**: four fifths of what never ran are behind a comparison or a branch, but only 10 to 24 % of what is behind one never runs. A stop saves 14 to 24 µs then, and takes 9 in all other cases:
  it does not pay behind any kind of instruction.
- What is left is the 8 µs that each of 48,600 pieces takes. 7,400 of the ways of tsc translate nothing, they lead to code there is.

## Calls of built-in functions from machine code

A call of a function that does next to nothing (`Object.is`, `isFinite`) takes 32 ns, in Node 0.5 to 12: 12 ns of machine code (what is in registers goes home, out, in again), 8 in `jit_through`, 3 in `call_native`, the
rest in the function. No single place is more than 2 ns. Machine code cannot call them itself, as C cannot be handed the Vm.

| | tsc | babel | eslint | webpack | prettier | serve |
|---|---|---|---|---|---|---|
| Such calls from machine code | 73,000 | 71,000 | 36,000 | 17,000 | 129,000 | 560,000 |
| If each took 10 ns less | 0.03 % | 0.10 | 0.04 | 0.02 | 0.09 | 0.18 |

So a shorter way for all of them is worth nothing to a program; what programs call most is done in machine code already. It is worth to look at what such a function does itself: the most in prettier was `repeat`.

## Sorting short lists

Nanoseconds for a copy and its `sort`, least of several rounds (run 52926818363, before and now with the same Blood; the profile did not know the new code):

| Elements | 2 | 5 | 10 | 20 | 50 | 200 |
|---|---|---|---|---|---|---|
| Numbers, no function: before | 237 | 607 | 1,807 | 5,054 | 17,583 | 102,902 |
| now | 125 | 209 | 282 | 781 | 2,115 | 13,139 |
| Node | 100 | 209 | 461 | 920 | 4,050 | 22,897 |
| Texts, no function: before | 147 | 270 | 403 | 686 | 3,016 | 21,962 |
| now | 114 | 151 | 324 | 776 | 3,697 | 22,926 |
| Node | 92 | 146 | 307 | 691 | 3,896 | 23,871 |

- Without a function numbers were made to texts anew for each comparison. A whole number has a key now that is in the order of the texts (`text_key`), and other values get their text once. Up to 16 numbers or texts are
  sorted where they are (`sort_few`).
- With a function, lists up to 63 are one run, and need no lists of runs: 8 to 16 % less for 2 to 50 elements (run 52927984553). Longer ones take the same time when a program sorts only those; after many short ones it was
  anything from 13 % more to 38 % less, by which code was made first.
- `(a, b) => a.localeCompare(b)` takes 2.1 to 3 times Node's time: each comparison is a call of a built-in function (see above).

## JSON.stringify by kinds of values

Nanoseconds for a call, least of four rounds in turn, bode built without a profile, on GitHub's machines (`tools/count/json_kinds.js` of the branch `wip/shares`):

| | bode | Node | | bode | Node |
|---|---|---|---|---|---|
| a number | 58 | 26 | 100 whole numbers | 1,130 | 796 |
| `{}` | 104 | 38 | 100 doubles | 3,807 | 2,382 |
| `{a:1}` | 119 | 52 | 100 short strings | 1,438 | 733 |
| 5 whole numbers | 187 | 87 | 100 objects | 8,107 | 4,939 |
| 5 objects | 310 | 232 | an order with its lines | 2,072 | 1,434 |
| 5 strings of 40 | 276 | 311 | 1000 rows | 305,000 | 418,000 |
| a string of 4000 | 1,135 | 1,540 | an object with `toJSON` | 1,364 | 490 |
| 4000 units, not Latin | 1,161 | 4,597 | a dictionary of 200 names | 8,214, now a quarter less | 2,114 |

- **Small texts** take 30 to 65 ns more than in Node, whatever is in them. No part of that stands out: going from machine code into the native and back is a quarter to a third, making
  the string a fifth, `json_stringify` and `json_plain` a seventh each, the look for `toJSON` in `Object.prototype` a tenth. Large texts are level or faster.
- **Dictionaries**, and all objects whose shape is their own, took a whole property out of the shape for each name, which was copied twice. Name, flags
  and value are now read one after the other: 23 to 29 % less.
- **Tried and left out**: one function for all small values in the three loops (lists of whole numbers 19 % slower, of strings 16 %), and a check of short texts with a comparison less
  (strings 4 to 10 % slower).
- **Doubles** are a quarter digits and a fifth the search for the shortest ones.

## What is left

- **Elapsed time**: Node compiles and collects on other threads, so what counts for whoever waits is 1.1 to 2 times Node's. Making machine code reads the heap everywhere and
  cannot go to a thread as it is.
- **css, misc, jsdom**: nothing stands out any more. Of css the parser is 14 %, the bytecode compiler 12 %, making machine code 10 %, regular expressions 10 %, the collector 6 %. Files are
  looked for as often as in Node.
- **webpack** waits for its minifier (terser), which runs in a worker and takes 1.4 times the CPU time of Node.
- **Parsing on a thread** was tried (`feat/ahead`, not merged): it foresaw 975 of the 1,139 files of jsdom, but saved no time on a busy machine and took 8 to 25 % more CPU time.
- **`module.enableCompileCache`**: tsc and others ask for it. bode only keeps formats of files there. It could keep where functions are and what they use, so that their bodies are
  not parsed until they are called, as is done for the library (`lib_bodies`).
- **Memory of tsc**: 253 MB against 223. Objects are still the largest part. What else is known: the ways to compile a function again (11 MB in tsc-big) could be packed as the exits are,
  bodies of functions could be let go while the rest of a file is still being parsed, and one byte per character would save 6 MB in tsc-big.
- **Calls of natives that make objects** take 100 ns and more, where Node has them in machine code or sees that nobody keeps the object: `next()` by hand (130 to 200, Node 1 to 12; `for...of` is not
  concerned), `groupBy`, `Object.create`.
- **Exchanging** two variables by `[x, y] = [y, x]` makes an array (18 ns, Node 0.3, which sees that nobody keeps it).

## Parts, before


Milliseconds of samples. *Functions* is machine code made from JavaScript, *shared* the pieces that all functions use (calls, properties).

| | tsc | jsdom | css | eslint-big | prettier-big | babel-big | jest |
|---|---|---|---|---|---|---|---|
| Parser | 150 | 296 | 316 | 100 | | 102 | 184 |
| Bytecode compiler | 102 | 162 | 190 | | | | 146 |
| Making machine code | 420 | 167 | 248 | 565 | 643 | 408 | 179 |
| Functions | 546 | | | 571 | 582 | 392 | |
| Shared | 246 | | | 260 | 296 | 188 | |
| Interpreter | 263 | 235 | 346 | 458 | 458 | 415 | |
| Steps out of machine code | 74 | | | 100 | 142 | 116 | |
| Collector | 126 | 112 | 156 | 306 | 374 | 190 | |
| Regular expressions | 40 | 60 | 145 | 140 | | | |

- **Making machine code** is the largest part that Node does not have on its main thread: 15 to 23 % of every program that runs for more than
  a second.
  - 60 % of the machine code are exits, and only 4 % of those that were made are ever taken (tsc: 4,936 of 115,823; a step of the interpreter
    is prepared 30,000 times and 10 % of them happen).
  - Each piece changes the protection of its pages twice, which is 14 % of the time.
  - Pieces over 16 KB are 6 % of all, and take 35 % (tsc) to 50 % (prettier) of the time.
  - Later compiling does not help: with twice the calls before a function is compiled tsc takes 6 % longer, prettier 7 %, eslint 2 %; with four times
    the calls 8 %, 12 % and 9 %. Neither does waiting longer before an exit gets its own code.
- **The parser** takes 19 to 29 ns for each character and Node 6 to 13, which skips the bodies of functions. Characters read: tsc 6 MB, jsdom 10.7,
  css 9.7, misc 5.8, webpack 8. tsc, eslint and others ask for `module.enableCompileCache`: Node then takes the compiled code from the disk.
- **Steps out of machine code**: 1.7 million in tsc. 647,000 are returns from hot functions that the interpreter had called, 290,000
  assignments of properties to objects of many shapes, 140,000 calls of native functions, 50,000 beginnings of `for of`.

## Tools

`BODE_JIT=log` ends each `jit: code` line with the bytes that are not exits, the exits made, those with code of their own and nanoseconds, and
says at the end how many exits were taken. `BODE_JIT=heat:N,side:N` changes when functions and exits are compiled.

`BODE_HEAP=parts` tells at the end what the heap consists of, with the room of lists that is not used.
