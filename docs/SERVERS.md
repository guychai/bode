# Where the time of a request goes

How things stand is in the last sections, from "What a connection costs" on; before them, in the order of time, what was found and changed.

Taken on 2026-12-27 at the head of `feat/speed4`, before phase 5 of the work on speed. Three servers, 16 connections that stay open, a request at a time on each: `hello` (`res.end('hello world')`), `express` (JSON in and out) and
`proxy` (undici in front of another server). The profiles were taken on a machine that was busy with other work, and scaled to the CPU time measured when it was quiet: shares count, not the last digit.

## System calls

The same as Node's: one `read` and one `write` for each request, two of each for the proxy, and one wait for up to 16 events. No timer or descriptor is touched. Two differences that do not matter here:

- bode waits with `poll`, Node with `epoll`. With thousands of idle connections that would matter: `poll` looks at each.
- Node sends headers and body with `writev`, bode as one text, joined before.

| µs for each request | hello | express | proxy |
|---|---|---|---|
| CPU time, bode / Node | 30.8 / 13.0 | 110.6 / 33.2 | 120.4 / 42.9 |
| of it in the kernel | 10 / 8 | 13 / 10 | 25 / 20 |
| outside | 20.5 / 5 | 97 / 23 | 95 / 23 |

So all there is to gain is outside the kernel, where bode takes four times as long.

## By kind

| µs | hello | express | proxy |
|---|---|---|---|
| Machine code of the functions themselves | 5.7 | 27.3 | 36.4 |
| Machine code they share: calls 3.5, in and out 3.6, comparing texts 3.8, assigning 1.6 (express) | 2.8 | 16.5 | 13.6 |
| Native functions | 6.7 | 31.5 | 24.4 |
| Making objects | 2.1 | 7.2 | 6.9 |
| Collector | 2.5 | 10.4 | 9.1 |
| Exits to the interpreter and the way to a native function and back: 21, 100 and 130 a request | 0.7 | 4.1 | 4.7 |

### Objects: 14 % or a third?

Both numbers were right, for different things. Share of the time outside the kernel:

| | hello | express | proxy |
|---|---|---|---|
| Objects: made, marked, swept | 23 % | 18 % | 17 % |
| Strings: made, swept, joined | 9 % | 3 % | 2 % |
| `malloc` and `free` for all else: blocks of objects, bytes of strings and buffers, lists that native functions need for a moment | 10 % | 11 % | 7 % |
| Together | 42 % | 32 % | 26 % |

What a new layout of objects can gain is the first line and a part of the third: at most 20 to 25 µs of the 110 of Express. The rest is looked for here.

# After the work of phase 5

Taken on 2026-12-27 at the end of `feat/servers`: the binary from before, the new one and Node in turns, each the least of 9 to 18 runs, as the machine was busy with other work.
That made all of them slower than in the tables above, so compare within a row. Node needs some 100,000 requests until it is at its best.

| µs of CPU time for each request | before | after | Node | after / Node |
|---|---|---|---|---|
| hello | 36.2 | 26.6 | 15.8 | 1.7 |
| json | 51.1 | 39.2 | 21.3 | 1.8 |
| express | 121 | 89 | 41.5 | 2.1 |
| file (64 KB) | 204 | 179 | 133 | 1.35 |
| proxy | 152 | 123 | 47.2 | 2.6 |

| | before | after | Node |
|---|---|---|---|
| hello, 5,000 requests a second: 50th percentile, µs | 57 | 38 | 30 |
| the same, 99th percentile | 9,600 | 6,300 | 1,300 |
| express, 1,500 a second: 50th percentile | 548 | 157 | 111 |
| the same, 99th percentile | 33,800 | 14,200 | 1,800 |
| CPU with 3,000 idle connections and 3,000 requests a second | 241 % | 28 % | 18 % |
| Memory for an idle connection, KB | 10.6 | 6.0 | 12.4 |

| ns | before | after | Node |
|---|---|---|---|
| `await` in a function that need not wait | 323 | 237 | 31 |
| `await` of one such function | 522 | 436 | 88 |
| `await` of a promise that is pending | 1,337 | 1,192 | 187 |
| `Promise.all` | 3,015 | 1,629 | 454 |
| `process.nextTick` | 224 | 134 | 85 |
| `queueMicrotask` | 475 | 326 | 42 |
| `emit` with listeners of several kinds | 109 | 72 | 32 |
| `String(number)` | 123 | 25 | |
| `push` into a stream that flows, bytes / objects | 214 / 413 | 232 / 456 | 28 / 77 |
| `for await` over a stream | 2,857 | 2,643 | 364 |

Then `await`, promises and web streams came into machine code (`feat/async`). Nanoseconds, a quiet machine; short streams in microseconds from making to end:

| | Before | After | Node |
|---|---|---|---|
| `await` of a new promise that is fulfilled | 897 | 64 | 51 |
| `await f(i)` of an async function | 206 | 7 | 31 |
| `await` with `try` and `finally` | 593 | 11 | 62 |
| `await` of `process.nextTick` | 968 | 485 | 141 |
| `Promise.all` of two | 1,544 | 1,067 | 289 |
| `then()` | 170 | 174 | 46 |
| `queueMicrotask` | 214 | 16 | 24 |
| async generator | 650 | 101 | 88 |
| `for await` over a stream | 1,719 | 733 | 176 |
| chunk of a web stream: read / write / through a `TransformStream` | 2,307 / 1,924 / 7,114 | 558 / 546 / 2,759 | 470 / 162 / 430 |
| short stream: `Readable` / `PassThrough` / `pipeline` / web, µs | 3.4 / 4.6 / 63 / 9.6 | 2.0 / 3.0 / 34 / 3.8 | 1.7 / 1.7 / 26 / 1.0 |

Then the queue of jobs came into machine code, and functions became a part of their callers more often (`feat/jobs`). Nanoseconds, best of five rounds on a busy machine:

| | Before | Now | Node |
|---|---|---|---|
| `then()`: a value / a chain / a new closure each time | 114 / 176 / 133 | 26 / 44 / 43 | 19 / 17 / 22 |
| `then()` on a promise that is resolved later | 264 | 78 | 42 |
| `then()` that returns a promise / that throws, with `catch` | 387 / 258 | 82 / 111 | 55 / 127 |
| `finally` | 1,161 | 75 | 97 |
| `await` of a promise that is resolved later | 481 | 104 | 62 |
| async functions that wait, 3 deep | 1,558 | 324 | 180 |
| `await` of an object with a `then` | 591 | 220 | 58 |
| `Promise.all` / `allSettled` / `any` / `race` of 10 async functions, each | 265 / 326 / 255 / 256 | 152 / 247 / 156 / 163 | 49 / 126 / 60 / 58 |
| the same of 1,000 | 162 / 201 / 141 / 142 | 73 / 154 / 71 / 70 | 38 / 110 / 52 / 49 |
| `for await` over an iterator of one's own | 101 | 68 | 31 |
| a piece of 64 bytes: read / written / through a `Transform` | 73 / 90 / 241 | 40 / 31 / 133 | 15 / 18 / 49 |
| a piece of 64 bytes through a `pipeline` of three | 512 | 375 | 70 |

## What remains, and why

- **The code of the functions themselves**, a third of the time of Express: calls and access to properties.
- **Exits to the interpreter**: some 45 for a request of Express. Nearly all are natives that machine code leaves for: regular expressions, `JSON`, hashes, headers. A
  way to call Blood on top of the machine's stack would save about a third of each.
- **Streams and promises**: see "After the work on streams" below. What is left is the code of the functions themselves.
- **The 99th percentile** was the collector, which marked for 3.5 ms and then freed 200,000 objects at once. It frees them in slices now ([ALLOCATION.md](ALLOCATION.md)): the longest stop of a small server is
  about 0.8 ms, of Express 1.5 ms, and the 99th percentile of Express went from 29 to 5.6 ms on a busy machine where Node had 7.1 (on a busier one from 31 to 12, Node 16). The figures of the table above are from before that.
- **A server that has just started** answered its first 300 requests in the interpreter and then made the machine code for all of them at once. Now functions of a server are translated after 75 calls
  instead of 300, and a turn of the event loop makes machine code for half a millisecond, or for as long as it runs otherwise ("When to compile" in [ARCHITECTURE.md](ARCHITECTURE.md)). From the first request on, worked out
  from the processor time of each request, 99th percentile and longest answer in ms:

  | | before | now | Node |
  |---|---|---|---|
  | `hello`, 1,000 requests a second | 2.9, 8.2 | 1.0, 3.4 | 0.3, 2.7 |
  | Express, 300 a second | 6.9, 15.7 | 3.4, 14.0 | 2.9, 10.4 |
  | `hello`, 5,000 a second | 13.5, 17.5 | 16.9, 19.0 | 0.8, 3.2 |
  | Express, 1,500 a second | 17.2, 17.4 | 23.0, 23.8 | 9.4, 12.0 |

  The last two ask for more than a cold server can do. Their worst moment got worse, as code that has to wait is run by the interpreter, but it is over sooner: starting costs a third less processor
  time (Express 105 ms instead of 157, Node 115). For servers that are warm no difference is certain; it is 5 % at most.
- **When the kind of load changes**, the longest answer is that to the first new request, for which modules are loaded: 11 ms with Express, as before; Node 5 to 8.
- **From the layout of objects** these would help: the kind of value of a property known by shape; `length` and `name` of native functions made only when asked for;
  machine code for a typed array over an `ArrayBuffer`.

# After the work on streams

Taken on 2026-12-28 at the head of `feat/streams`. "Before" is `main` before it (648c308).

| ns | before | now | Node |
|---|---|---|---|
| a piece of 64 bytes: read / written / through a `Transform` | 43 / 26 / 105 | 33 / 23 / 54 | 17 / 14 / 38 |
| a piece of 64 bytes through a `pipeline` of three | 250 | 145 | 63 |
| `Promise.all` / `race` of 10 async functions, each | 216 / 161 | 130 / 125 | 77 / 64 |
| `await` of an object with a `then` | 227 | 67 | 74 |
| `for await` over an async generator / an array | 107 / 54 | 101 / 53 | 82 / 96 |

These are the least of many rounds. `pipeline` varies by a quarter from run to run, with what the first chunks happened to find: how its functions become one piece of machine code is told under
"Calls without a call" in [ARCHITECTURE.md](ARCHITECTURE.md).

Whole servers gain little. Processor time of a request of a warm server in µs, the least of four rounds in turns, on a machine that was busy (so all three are higher than above):

| | before | now | Node |
|---|---|---|---|
| `hello` | 26.4 | 25.4 | 18.2 |
| JSON in and out | 43.2 | 41.5 | 25.7 |
| Express | 95.1 | 95.0 | 51.9 |
| `proxy` | 134.7 | 130.9 | 61.5 |
| a file of 64 KB | 189.8 | 183.7 | 138.0 |

The largest share of Express is the machine code of the functions themselves, 26 %, with no line above half a percent; the kernel has 24 %, natives 16 %, shared machine code 14 %, `malloc` 9 %, the collector 3 %.

99th percentile and longest answer of warm servers in ms, worked out from the processor time of each request, medians of three runs:

| | before | now | Node |
|---|---|---|---|
| `hello`, 5,000 a second, from the 15,000th request on | 0.19, 1.3 | 0.73, 7.2 | 0.31, 0.9 |
| the same from the 21,000th on | 0.13, 1.2 | 0.11, 0.9 | 0.16, 0.4 |
| Express, 1,500 a second, from the 7,500th on | 0.56, 2.0 | 0.74, 5.8 | 0.44, 0.8 |
| the same from the 7,900th on | 0.59, 2.0 | 0.64, 1.9 | 0.44, 0.8 |

What is longer now is that functions grow, once each, after 100,000 calls that were refused before: a piece of 60 to 90 KB takes 3 to 6 ms, and a `hello` server has four such functions, 10 ms together. Smaller
limits did not make that clearly shorter, and `pipeline` needs the room. In runs of 8 seconds one more such stop of 4 ms came after that. Node compiles in another thread. The next section is about what became of these stops.

# After the work on pauses

Taken on 2026-12-28 at the head of `feat/pauses`. Branches within functions that are part of a larger piece of machine code are made when they are first taken ("Calls without a call" in
[ARCHITECTURE.md](ARCHITECTURE.md)). "Streams" is the state of the section before, "before" that of `main` before both (648c308).

99th percentile and longest answer in ms with all of the warm-up in which functions grow, worked out from the processor time of each request, medians of four fresh processes (Express: three), all four
programs in turns on a machine that was busy. The window begins earlier than in the table above, at the 10,000th request (JSON the 8,000th, Express the 3,000th), as functions grow earlier in some runs:

| | before | streams | now | Node |
|---|---|---|---|---|
| `hello`, 5,000 a second | 0.23, 3.8 | 0.52, 12.2 | 0.11, 1.0 | 0.25, 0.9 |
| JSON in and out, 4,000 a second | 0.58, 5.4 | 0.80, 13.3 | 0.41, 1.3 | 0.24, 1.0 |
| Express, 1,500 a second | 0.57, 2.0 | 0.60, 2.0 | 0.59, 1.9 | 0.38, 1.0 |

What was left were the stops of the collector, see below. No piece of code took more than 0.93 ms in these servers:

| | code, streams | code, now | compiling, ms | longest piece, ms |
|---|---|---|---|---|
| `hello` | 754 KB | 597 KB | 34, now 25 | 2.5, now 0.6 |
| JSON | 1,123 KB | 685 KB | 52, now 32 | 16.3, now 0.5 |
| Express | 1,642 KB | 1,354 KB | 52, now 55 | 0.9, now 0.9 |
| `tsc` | 5,729 KB | 3,775 KB | 176, now 139 | 8.5, now 2.8 |
| webpack | 28,799 KB | 15,715 KB | 969, now 601 | 18.7, now 11.0 |

The times are of single runs, and a piece is sometimes interrupted by another program. `Transform` and `pipeline` are as fast as before or faster (54 and 155 ns for each piece of 64 bytes; 58 and 186 without
the change, in the same rounds). `tsc` takes 15 MB more memory, 336 rather than 322, for the state that such branches begin with; webpack takes less. Small programs start as fast as before.

## The collector's stops

Taken on 2026-12-29 with values of 8 bytes in objects (`feat/merge-3`), without and with `feat/pauses`, as above; medians of three fresh processes, all in turns on a machine that was busy:

| 99th percentile, longest, in ms | without | with | Node |
|---|---|---|---|
| `hello` | 3.54, 14.7 | 0.13, 1.1 | 0.18, 0.7 |
| JSON in and out | 2.60, 17.8 | 0.19, 1.1 | 0.27, 0.9 |
| Express | 0.58, 1.8 | 0.33, 1.6 | 0.28, 0.7 |

What the dead leave to be done is spread over stops, now every 4,000 allocations rather than every 20,000. In Express a stop took up to 0.7 ms at one request in a hundred, which was the 99th percentile;
now it is 0.15 ms at most. The work of all of them together is the same. A collection takes 1.2 ms rather than 1.45, as the keys of shapes that share a table are visited once. 1.1 ms of that is marking 21,000 objects,
every 820 requests: that could only be cut up with a write barrier. `tsc` takes 283 MB with the branches and 266 without, for the same time.

Those 17 MB were the state that branches not yet taken begin with (`Later`, `Inner`, copies of `Level`) and that of the functions in each piece (`JitFun.bodies`), in many small vectors. Exits
were packed to 20 bytes before (`jit_exits.blood`), and these are since 2026-12-29 (`jit_pack.blood`). Putting off branches only in pieces of more than 4 KB was tried: it saved nothing, and the code of webpack grew from 15 to 22 MB.

# After the work on networking

Taken on 2026-12-30 with `tools/bench/servers.mjs` on two of GitHub's machines (run 52850754287), three binaries in turns, each with a folder for temporary files and compiled code of its own. Processor time of a
request in µs, the least of eight rounds. "Before" is before what is told below.

| | before | now | Node | now / Node | the second machine, before / now / Node |
|---|---|---|---|---|---|
| `hello` | 14.4 | 15.3 | 10.5 | 1.45 | 18.9 / 18.7 / 14.5 |
| `head`: `setHeader`, `writeHead`, a `Buffer` | 19.1 | 18.4 | 15.1 | 1.2 | 24.5 / 24.2 / 19.0 |
| `json`: in and out, 20 rows | 30.9 | 27.4 | 21.6 | 1.25 | 35.6 / 33.8 / 26.7 |
| `parts`: four `write`s, chunked | 20.3 | 17.8 | 14.9 | 1.2 | |
| `page`: 64 KB from a `Buffer` | 30.5 | 27.3 | 24.8 | 1.1 | 44.7 / 39.0 / 32.7 |
| `file`: 64 KB through a stream | 178 | 171 | 169 | 1.0 | |
| `proxy`: `http.request` for each request | 83.5 | 77.3 | 51.9 | 1.5 | 113 / 112 / 75 |
| `fetch` for each request | 107 | 104 | 133 | 0.8 | |
| Express | 39.0 | 39.0 | 34.2 | 1.15 | |
| Fastify | 25.9 | 24.0 | 15.7 | 1.55 | |

Two passes on one machine differ by up to 10 %, in an earlier run `parts` and `proxy` came out worse than before. What is sure is the gain of `page` and `json`, some 5 to 13 %; `hello` has none. bode took 165 MB at the end of all, Node 220.

What was changed, measured alone (ns, on a busy machine):

| | before | now | Node |
|---|---|---|---|
| `JSON.stringify` of 20 rows of four fields | 5,670 | 2,900 | 2,000 |
| the same of 20 texts of 200 letters | 5,740 | 1,310 | 670 |
| the same of 20 quarters | 1,260 | 450 | 350 |
| `new ServerResponse` and `writeHead` with two headers | 1,700 | 850 | 230 |
| `setHeader` | 340 | 90 | 145 |

- Heads of answers are put together and checked by one native (`headText`), unless there is something unusual in them.
- Bytes from 4 KB on go to the system from where they are, with `writev`. They were copied twice.
- Requests and responses have places for their usual events from the start, as in Node, and keep them when a listener goes. A `delete` made each such object one with a shape of its own: 8 µs of a `proxy` request.
- `getOption` had left machine code each time, as had a header check with `find`.

A profile of `proxy` by address (`perf` with the clock of the kernel): kernel 35 %, functions 29 %, natives 17 %, shared machine code 15 %, `malloc` 3 %. No function has more than 2.2 %. Of the shared code the search for
properties at places where many shapes come by is the largest part, some 7 %; Node's profile has the same at its top (`LoadIC_Megamorphic`). `hello`: kernel 52 %, functions 22 %, natives 16 %, shared 7 %. So nothing single is left here
that would change much.

# What a request consists of

Counted on 2026-12-30, before any change. System calls for each request, bode / Node, connections that stay open:

| connections | `hello` | `json` | `parts` | `page` | `proxy` | `fetch` |
|---|---|---|---|---|---|---|
| 1 | 3.0 / 3.4 | 3.0 / 3.3 | 3.0 / 3.3 | 3.0 / 3.4 | 11.0 / 11.4 | 9.0 / 9.3 |
| 50 | 2.0 / 2.1 | 2.0 / 2.2 | 2.0 / 2.3 | 2.0 / 2.2 | 8.1 / 8.5 | 6.1 / 6.4 |
| 500 | 2.0 / 2.1 | 2.0 / 2.1 | 2.0 / 2.2 | 2.0 / 2.0 | 8.0 / 8.5 | 6.0 / 6.4 |

One read, one write, a share of a wait; no timer and no `epoll_ctl`. A request of `hello` makes 5.2 KB of objects (Node 4.5), and the same ticks, events and listeners as in Node. So nothing can be left out: what differs is what each step costs.
Where the time of warm servers goes, µs for each request, bode / Node (run 52855731637):

| | all | kernel | machine code | natives and libc |
|---|---|---|---|---|
| `hello` | 15.9 / 12.8 | 7.7 / 7.6 | 5.8 / 2.2 | 2.4 / 3.0 |
| Fastify | 25.5 / 17.7 | 9.8 / 8.5 | 10.0 / 3.8 | 5.7 / 4.5 |
| `proxy` | 88.6 / 78.5 | 28.3 / 28.2 | 46 / 26 | 13.8 / 23.2 |
| Express | 43.5 / 45.8 | 11.9 / 13.4 | 22.7 / 13.6 | 8.6 / 16.7 |

The collector has 2 to 4 % of it, the interpreter nothing. The machine code is flat: no line has 1 %. Searches for a key that is worked out (`o[k]`) are 4 to 5 % everywhere.

What was changed: heads are read eight bytes at a time; names of headers that came by are kept with what is to be done with them; an answer that is one text is not corked; `JSON.stringify` keeps the heads of objects from
call to call; `Object.prototype.toString` answers with texts that are there; streams are destroyed by the bits of their state, as in Node. Alone (ns):

| | before | now | Node |
|---|---|---|---|
| `JSON.stringify` of an answer of Fastify, 342 letters | 1,950 | 1,490 | 950 |
| the same of `{ a: 1, b: 'x' }` | 290 | 150 | 80 |
| `Object.prototype.toString.call` | 250 to 1,000 | 25 to 270 | 26 to 190 |

And all together, µs of processor time, the least of 14 rounds, three passes (run 52872367605; Express and Fastify: the least of 8, two passes of run 52870121048 on a slower machine):

| | before | now | Node | before / Node | now / Node |
|---|---|---|---|---|---|
| `hello` | 11.9 | 11.0 | 9.5 | 1.25 | 1.16 |
| `json` | 18.2 | 17.2 | 14.9 | 1.22 | 1.15 |
| `parts` | 13.9 | 13.4 | 11.7 | 1.19 | 1.15 |
| `proxy` | 57.2 | 49.8 | 42.0 | 1.36 | 1.19 |
| `fetch` | 67.7 | 63.7 | 90.2 | 0.75 | 0.71 |
| Express | 57.3 | 49.3 | 42.4 | 1.35 | 1.16 |
| Fastify | 29.0 | 24.6 | 15.6 | 1.86 | 1.58 |

A server of WebSockets with compression has two streams of zlib for each. Making one more looked through all others for a free number: 5 µs with few, 250 µs with 40,000 open; now it takes the last number that was given back. A pair took 254 KB
after one short message, as the window and the chains were made at full length; they grow with what comes, and it takes 126 KB (Node 57 to 86, without garbage). The tables of the fixed codes, which short messages have, were built for
each block, and are constants now: a block of one letter is read in 1.3 µs, which were 4.3.

# What a connection costs

Taken on 2026-12-31 on GitHub's machines (run 52924428179), processor time in µs, the least of 5 to 9 rounds in turns. "Before" is the same version of bode without what is told below, measured twice in each run, of which the
lower is shown: two passes differ by up to 10 %, and by more for a single stream of HTTP/2.

Requests, by `tools/bench/servers.mjs`, where nothing was changed this time (EPYC 9V74 / Xeon 8573C):

| | bode | Node | bode / Node |
|---|---|---|---|
| `hello` | 14.1 / 13.6 | 10.9 / 10.1 | 1.3 |
| `head` | 16.6 / 16.6 | 14.3 / 14.7 | 1.15 |
| `json` | 22.2 / 23.3 | 20.1 / 21.6 | 1.1 |
| `parts` | 16.2 / 16.9 | 14.4 / 15.1 | 1.1 |
| `page` | 30.4 / 26.4 | 26.1 / 24.9 | 1.1 |
| `file` | 165 / 169 | 162 / 173 | 1.0 |
| `proxy` | 77.5 / 70.8 | 59.0 / 49.9 | 1.35 |
| `fetch` | 97 / 101 | 131 / 133 | 0.75 |
| Express | 42.9 / 35.3 | 37.7 / 32.3 | 1.1 |
| Fastify | 21.1 / 21.0 | 15.4 / 15.7 | 1.35 |
| memory at the end, MB | 153 / 158 | 230 / 278 | 0.6 |

Connections, by `tools/bench/connections.mjs`, before / now / Node, with Node at the other end. Handshakes are of TLS 1.3 with new connections:

| | server, EPYC 9V45 | server, EPYC 9V74 | client, EPYC 9V45 |
|---|---|---|---|
| handshake, P-256 certificate, X25519 | 431 / 409 / 300 | 610 / 593 / 460 | 621 / 597 / 834 |
| the same with ML-KEM, the usual group | 473 / 429 / 325 | 710 / 642 / 469 | 715 / 670 / 819 |
| RSA certificate of 2048 bits, X25519 | 818 / 675 / 466 | 1,258 / 970 / 711 | 610 / 595 / 828 |
| the same with ML-KEM | 902 / 701 / 547 | 1,356 / 1,011 / 734 | 698 / 657 / 922 |
| resumed | 317 / 311 / 253 | 469 / 461 / 344 | 396 / 380 / 516 |
| https, 1 KB | 20.2 / 19.6 / 19.4 | 34.9 / 34.8 / 28.3 | 42.9 / 33.1 / 23.7 |
| https, 100 KB | 79 / 66 / 45 | 111 / 100 / 77 | 123 / 95 / 85 |
| WebSocket (`ws`), small / 1 KB, now only | 9.4 / 10.4, Node 8.7 / 9.0 | 11.5 / 13.7, Node 10.1 / 11.2 | 10.0 / 11.6, Node 8.8 / 9.4 |
| the same with compression | 79 / 74, Node 62 / 62 | 129 / 129, Node 84 / 87 | 82 / 82, Node 64 / 62 |

HTTP/2 on an EPYC 7763, which is older and without 52-bit multiplication, before / now / Node:

| | server, plain | server, TLS | client, plain | client, TLS |
|---|---|---|---|---|
| 100 bytes, 1 stream | 145 / 156 / 132 | 146 / 159 / 133 | 124 / 130 / 128 | 134 / 146 / 158 |
| 10 streams | 45 / 44 / 35 | 38 / 37 / 32 | 41 / 41 / 30 | 39 / 38 / 32 |
| 100 streams | 28 / 30 / 19 | 26 / 26 / 25 | 33 / 33 / 18 | 28 / 28 / 22 |
| 100 KB, 1 stream | 240 / 286 / 185 | 330 / 318 / 274 | 249 / 276 / 275 | 360 / 350 / 301 |
| 10 streams | 198 / 208 / 152 | 285 / 300 / 238 | 206 / 206 / 192 | 328 / 331 / 264 |
| 100 streams | 221 / 237 / 166 | 304 / 311 / 240 | 205 / 206 / 252 | 328 / 312 / 297 |

What is sure of it: the handshakes and https. For HTTP/2 these differences are noise; what was changed there was measured alone, see below.

What was changed, and what it brings alone:

- **Signing with RSA**: 682 µs are 380 (Node 240) where the processor multiplies numbers of 52 bits (AVX512-IFMA). Other processors stay as they were (EPYC Milan: 867, Node 812). Both primes of
  the key are worked on at once, since each step of a product waits for the one before; one after the other it was 510. Of what is left the powers are the most; then the numbers that hide what is signed, which are made
  new for each signature. OpenSSL keeps and squares them, which would save some 5 % of a handshake and hold secrets for longer.
- **ML-KEM**: 46 µs to close are 31, 55 to open are 35 (Node 22 and 31), by sixteen numbers of 16 bits at a time. A third of the rest is Keccak.
- **AES-GCM** takes sixteen blocks at a time where the processor does (VAES, VPCLMULQDQ): 16 KB in 10.9 µs instead of 14.0 (Node 9.3).
- **Handshakes**: the hash of what was said runs along instead of beginning anew each time, messages are put together with one copy, and lines for a key log are made only if somebody listens.
- **Memory of sealed records and of the output of HTTP/2** is given back as soon as the system has it, instead of at the next collection: 5 %
  of an answer of 100 KB over HTTP/2, in 35 of 36 comparisons on three machines (run 52926363069).
- **`https.Agent`** remembers the name of the connection that it worked out last, which each request asks for three times.

What was looked at and left:

- **P-256**: signing takes 36 µs, Node 23, or 3 % of a handshake: formulas without exceptions, which take the same steps for all numbers, and an inversion.
- **Small answers over HTTP/2** make the same system calls, bytes and frames as in Node. The time is spread over streams, events and frames, without a single cause.
- **Large answers over HTTP/2** are copied once into frames, and once more when they are sealed.
- **WebSockets with compression**: steps of zlib's streams, which work in other threads and are waited for.

# Whole applications

Taken on 2026-12-31 with `tools/bench/apps.mjs` on GitHub's machines (run 52952743248; three machines took three applications each, so compare within a row): nine small applications with the packages that people use, each over 16 connections, with a mix of requests that a user makes one after
the other. bode / Node. The percentiles are at a steady load, the same for both: half of what the slower one can do.

| | CPU of a request, µs | 50th, ms | 99th, ms | first answer from a cold start, ms | memory at most, MB | after 10 s of rest, MB |
|---|---|---|---|---|---|---|
| `shop`: Express, EJS, sessions | 272 / 220 | 1.33 / 0.87 | 13.3 / 12.8 | 133 / 123 | 74.1 / 123 | 58.2 / 97.1 |
| `notes`: Koa, Pug | 122 / 81.8 | 0.32 / 0.14 | 7.20 / 4.95 | 268 / 242 | 101 / 59.3 | 75.7 / 44.4 |
| `nest`: NestJS, compiled | 166 / 118 | 1.67 / 0.23 | 8.90 / 6.79 | 478 / 462 | 113 / 87.4 | 89.8 / 58.6 |
| `accounts`: Fastify, schemas, JWT | 37.7 / 23.8 | 0.08 / 0.06 | 4.65 / 4.10 | 142 / 129 | 96.8 / 64.5 | 78.4 / 36.5 |
| `graph`: Apollo, GraphQL | 183 / 103 | 1.21 / 0.20 | 8.35 / 7.64 | 178 / 158 | 125 / 182 | 79.1 / 52.8 |
| `chat`: socket.io, compression | 152 / 136 | 0.62 / 0.23 | 6.74 / 5.58 | 59.9 / 61.9 | 88.9 / 58.3 | 73.5 / 44.4 |
| `passage`: http-proxy, 4 MB each way | 606 / 674 | 1.26 / 1.15 | 11.3 / 10.4 | 39.5 / 43.7 | 51.8 / 141 | 38.1 / 96.2 |
| `pages`: React, as a stream | 560 / 253 | 0.67 / 0.30 | 6.23 / 5.39 | 51.9 / 57.0 | 53.2 / 101 | 36.0 / 34.1 |
| `stock`: Hono, node:sqlite | 169 / 98.4 | 0.22 / 0.14 | 3.54 / 3.28 | 48.2 / 69.7 | 53.3 / 52.5 | 36.8 / 35.1 |

So single requests are at 1.1 to 1.3 times the time of Node, and whole applications at 0.9 to 2.2. The network has little part in it: the same functions of `http`, `net` and streams are at the top of both profiles, with close
to the same time. What takes longer is what the applications do between the request and the answer:

- **Strings made of pieces**, in templates (EJS, Pug), in React's streams and in what GraphQL prints: joined ones are made flat when the next function looks into them.
- **`in` with names that are inherited**, getters on prototypes (Koa's `ctx`, Hono's `c.req`), and `filter` with small functions: repaired in the engine meanwhile, and in the figures above.
- **Statements of `node:sqlite`**: from the call to the first row.
- **`Reflect.apply` with a native function**: 135 ns, Node 15 to 70. And an object of a class that extends `Uint8Array`: 200 ns, Node 40.

These lie in the engine or in SQLite. What lay in the library, and is repaired (ns, on a busy machine):

| | before | now | Node |
|---|---|---|---|
| `crypto.timingSafeEqual` (JWT, sessions) | 1,520 | 220 | 75 |
| `headers.forEach` with four names | 1,670 | 180 | 220 |
| `new Headers({ … })` with four names | 2,590 | 1,730 | 1,830 |
| `tracingChannel.hasSubscribers` (Fastify asks for each request) | 114 | 18 | 5 |

- **`url.parse`** asks whether a package calls it, for a warning. That took 15 µs, as it made a list of all call sites; now the frames are asked. http-proxy, Apollo and others call it for each request.
- **The first lookup of a name**: `require('dns')` and a name that does not exist took 7.9 ms and take 2.6 (Node 3.4). All questions of a lookup go through one socket, as in the C library, and names are looked at without patterns.

`node tools/bench/apps.mjs --each NAME` has the cost of each kind of request, and `--profile 30` the functions in which the time goes, with those of Node beside them.

# After the headers that come again

Counted on 2026-12-31: of the 45,000 instructions that a request of `hello` takes outside of the kernel, reading its head took 7,000, and these read the same bytes as for the request before. What clients send again
and again is kept now ("Heads that come again" in `ARCHITECTURE.md`), names are found in small dictionaries without a call to the engine, and streams tell from the bits of their state whether they are
writable or destroyed. What it brings, µs of processor time, the least of 10 rounds (run 52947621768):

| | before | now | Node | now / Node |
|---|---|---|---|---|
| `hello` | 9.6 | 9.3 | 7.8 | 1.19 |
| `json` | 16.0 | 15.0 | 14.2 | 1.06 |
| `proxy` | 44.2 | 45.1 | 32.5 | 1.39 |
| `fetch` | 63.2 | 62.9 | 85.1 | 0.74 |

3 % of `hello`, perhaps 6 % of `json`, and nothing that could be told from the noise for the others. The rest is flat: four ticks take 260 instructions each, writing the text of an answer 1,300, and telling the
listeners 1,300. `proxy` reads and writes two heads for each request and has the most left.

# After the work on templates

Processor time of a request in microseconds, before, after and Node, in turns on one machine of GitHub, two times (`node tools/bench/apps.mjs pages notes stock shop`):

| | before | after | Node |
|---|---|---|---|
| React's pages | 340, 370 | 280, 299 | 174, 172 |
| Koa with Pug | 51.5, 53.6 | 44.4, 44.8 | 24.6, 26.5 |
| Express with EJS | 124, 129 | 108, 113 | 90, 97 |
| Hono with SQLite | 81.6, 81.5 | 80.8, 78.2 | 49.3, 46.9 |

What it was: names inside of `with` went to the interpreter (83 % of a page by EJS), React's functions with more than a hundred locals cleared them one by one (9 to 12 %), sums began with an empty text by a
call (12 % of the joins of Pug), names of headers were made in lower case and looked up anew each time, and each response made of a text was asked whether it is form data by an exception (a fifth of what
`new Response(text)` and all around it took in Hono, without its server for Node). "Templates" in ARCHITECTURE.md says how it is now.

What remains is spread out. A page by React is 3 to 4 million instructions with two exits: a tenth is writing
1,400 small pieces into the buffer of a stream (or 6 % joining them to a text), and the rest lies all over React's functions. A request to Koa without the network is 80,000, of which a setter that is called by a
computed name and whose value is used (`return this[target][name] = value`, which Koa does for each `ctx.body = ...`) took 4 %, as the interpreter did it, `Object.create` 2 % and the memory of
closures and lists 5 %. (The first two stay in machine code since: such a setter takes 33 ns instead of 200 and more. In the whole application with its server that is less than the measurements differ by.) In Pug, a third is appending 2,000 short texts to the page.

# Caches, and what they are not to blame for

A request to NestJS takes 1.2 to 1.8 times the processor time of Node's in bode, by the processor. What was looked for is why, with a simulator of caches (cachegrind), a trace of all addresses that a warm server reads and writes, and
trials on GitHub's machines. Per request to NestJS, after 30,000 of them:

| | bode | Node |
|---|---|---|
| instructions | 341,000 to 347,000 | 246,000 to 421,000, mostly about 330,000 |
| branches that were guessed wrong | 6,800 | 6,200 |
| code not in 32 KB | 15,600 | 9,600 |
| code not in 1 MB, 2 MB | 5,100, 380 to 560 | 600 to 670, 70 to 115 |
| data not in 1 MB, 2 MB, 8 MB | 3,000, 1,900, 1,700 | 1,150, 700, 200 |

So bode does not run more instructions, but fetches more code and data from farther away. 84 to 89 % of the missing code is machine code of functions, 2.8 MB for NestJS.

**Fewer copies of functions: not built.** With less merging (`BODE_JIT=ops:N`) the code shrinks to 2.0 MB, and neither the misses nor the time do. One copy of each function would bring about 5 % where the second cache has
1 MB, and 1 to 2 % with 2 MB. That is what a model gives, not a measurement.

**Code that lies closer together: tried twice, and dropped (2027-01-02).** All machine code of a warm server is dropped once, so that only what is hot is made again, side by side. In December that had given GraphQL 4 to
11 % and NestJS 2 to 5 %. Repeated with two processes of the unchanged binary beside it, three rounds on each of two machines, there is nothing left of it. Microseconds of processor time for each request:

| | unchanged, twice | made again, side by side | the same, with room between functions |
|---|---|---|---|
| NestJS | 122.2, 124.7 | 124.0 | 132.6 |
| GraphQL | 274.6, 271.3 | 277.2 | 291.2 |
| pages | 509.7, 504.0 | 501.1 | 511.9 |
| NestJS, second machine | 101.8, 102.6 | 103.4 | 106.4 |
| GraphQL, second machine | 230.2, 223.7 | 229.4 | 236.3 |
| pages, second machine | 405.8, 408.7 | 405.4 | 408.7 |

With code of half the density it takes 0 to 7 % more, so the distance does count, but what the hot code has in between now is not enough to be seen. Making it again costs 1.2 to 1.9 billion instructions once.

**The memory of new objects: not worth a change of the collector.** Of 1,900 lines of data a request that were not among the last 1 MB touched, about 850 are fetched when places for new objects are taken: what dead
objects own is freed just before (`next_group`). A place comes round once for each collection, after 36 MB of others. About 560 are the collector's marking, which reads all that lives, 56,000 objects, every 460 to 520 requests. But little
time goes there: taking places is 3.1 % of the time with all the work in it, marking 3.1 %. And a smaller heap, in which the same memory comes round sooner, does not make the rest of the request faster.
Microseconds without collections (of the collections), Xeon 8370C and EPYC 7763:

| allocations between two collections (`BODE_GC=N`) | NestJS | GraphQL |
|---|---|---|
| 2,000 | 184 (642), 171 (621) | 406 (1,596), 381 (1,522) |
| 10,000 | 141 (146), 149 (140) | 309 (350), 346 (336) |
| 30,000 | 135 (55), 143 (51) | 291 (137), 315 (123) |
| 80,000 | 134 (23), 141 (21) | 300 (58), 333 (54) |
| as it is, about 320,000 to 450,000 | 132 (9), 143 (9) | 276 (24), 310 (23) |
| 600,000 | 133 (5), 156 (4) | 310 (12), 302 (11) |

The smallest heaps also lose what the caches had with each collection, so this cannot show what a small area for new objects would do that needs no marking of the rest. It could save hardly more than those 3.1 %.

Looked at again in January 2027, in more applications and on more processors: with the freeing of the dead it is 4.4 to 7 % in NestJS and 7.5 to 9 % in GraphQL. Most of that is waiting for code and memory. Neither large pages nor asking for
the lines one by one made it worth a change ([ALLOCATION.md](ALLOCATION.md), "Taking a place in a running server").

**Ruled out before that:** calls (a merged one saves 11 to 17 ns), and functions that take others into them earlier (no steady gain, 7 to 34 % more memory).

# RxJS and class-validator: no single fault

They take 3.4 and 4.5 times as long as in Node, and were looked at from outside by samples of the processor (2027-01-01), for one cause as grpc-js and NestJS had. There is none:

| share of the time, % | RxJS: `of(i).pipe(map(f)).subscribe(g)` | class-validator: `validateSync` |
|---|---|---|
| machine code of the packages' own functions | 51 | 54 |
| making objects, functions, scopes and lists | about 20 | 13 |
| frames that are made late, and exits | 13 | 4 |
| collector | about 10 | 15 |
| the rest: shared pieces, natives | 6 | 14 |

A subscription to one value takes 875 ns, Node 258, and one more value through an operator about 290, Node 40. `validateSync` of an object with a list takes 7.7 µs, Node 1.7, and makes 237 objects. What is 13 % there is what an inlined function costs that makes a real call: its frame is written then, and RxJS is made of
short functions that call the next one. Node makes neither these frames nor many of the objects, as its compiler puts the whole chain into one function.

Such a late frame costs about 8 ns, of which 3 to 4 are writing it (measured by writing each several times). If all of them cost nothing, RxJS would take 12 to 14 % less time, pages by React 9, NestJS 7, `chat`, `stock` and
GraphQL 5 to 7, the other servers 1 to 4, and command line tools nothing. What was done: the numbers of a frame that are known are written two at a time (`Asm.store_two`), and a return that finds no address on the
machine's stack jumps by itself instead of through one place for all, where the processor cannot foresee it. Four calls inside each other with one real call at the end take 29 ns instead of 32, three 22 instead of 27, `next` of
a subject in RxJS 120 instead of 129, and recursion 7.5 instead of 8.2. Servers stay within what two copies of one binary differ by. Real calls for late frames, so that the processor foresees the return, gained nothing more.

# React once more

A page of `pages` takes 311 µs without its server, Node about 200 (2027-01-01). Samples of both, side by side: writing the 1,400 pieces costs about the same in both, 50 to 60 µs. What takes longer is the work on the elements:
`renderElement` 39 µs to 16, `retryNode` 27 to 11, `createElement` 26 to 12, `renderChildrenArray` 15 to 3. That is calls, frames, the entry of large functions and objects, and no single fault. Measured alone, most pieces
that React is made of take as long as in Node or less: `exec` of a regular expression, `encodeInto`, `subarray`, `Map.get`, `hasOwnProperty.call`. `for…in` does not: it took 10 ns more to begin, half of it for an object that held its place, which is gone now.

One thing stood out, and is repaired: 9 % were comparisons, mostly of a name with the many texts of a `switch`. From the second one on the code knows that the name is an atom, so each is one comparison of numbers: 40 cases take 10 ns instead of 21
(Node 11), and a page 6 % less.
