# Where the time of a request goes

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

## By module

The library with all it calls, in µs; beside it Node's functions of the same purpose, whose parser, collector and other native work are not in it (4 µs in each).

| hello | bode | Node |
|---|---|---|
| Parser (`internal/http_parser`): 2.8 for the native scanner in three calls, 1.1 for the collector that it sets off | 6.4 | in "native" |
| `_http_*` | 6.3 | 0.9 |
| Streams | 1.8 | 0.8 |
| Ticks, timers, hooks, the loop | 2.4 | 0.7 |
| Events | 1.1 | 0.5 |
| `net` and the handle under it | 1.4 | 0.1 |

| express | bode | Node |
|---|---|---|
| Parser | 7.5 | in "native" |
| `_http_*` | 17.1 | 3.5 |
| Streams | 4.7 | 2.2 |
| Ticks, timers, hooks, the loop | 6.5 | 0.8 |
| Events | 2.6 | 0.6 |
| `net` and the handle | 3.5 | 0.1 |
| `Buffer`, `StringDecoder`, `crypto.Hash` | 8.2 | 1.6 |
| Express, router, body-parser and the 14 packages they use | 40 | 9.5 |

| proxy | bode | Node |
|---|---|---|
| undici | 24 | 5.8 |
| Parser | 5.3 | in "native" |
| `_http_*` | 12.5 | 2.8 |
| Streams | 12.6 | 3.5 |
| Ticks, timers, hooks, the loop | 13 | 1.6 |
| Events | 9.3 | 1.4 |
| `net` and the handle | 5.3 | 0.5 |
| `Buffer` | 7.8 | 1.3 |

There is no single cause. The largest that belong together:

1. **The parser**: three calls into the scanner, each of which copies its registers, and eight strings a request that are mostly the same as in the request before.
2. **Texts compared by their characters** (`switch` over a name that was just made lower case; the search for a header): 3.8 µs of Express.
3. **Buffers**: `new FastBuffer(…)` goes through the interpreter, also for a piece of another buffer.
4. **Small native functions**: each costs about 50 ns to reach. `hrtime`, `Buffer.byteLength`, `Reflect.apply`, `String.prototype.trim`, `in` and `delete`, `Number()`.
5. **Properties that machine code finds nowhere**, as Express gives each request another prototype.
6. **Layers**: ten calls between the loop and `onHeadersComplete`.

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

http2, WebSocket and `fetch`, on a busy machine, in µs of processor time with Node on the other side:

| | bode | Node |
|---|---|---|
| http2 server: a small answer / 100 KB | 20 / 140 | 25 / 105 |
| http2 client: the same | 32 / 175 | 36 / 132 |
| `fetch`: small / JSON / 100 KB / with a body to send | 86 / 152 / 179 / 133 | 169 / 189 / 578 / 248 |
| `http.get` | 64 | 45 |
| `WebSocket` client: small / 100 KB / deflate | 21 / 156 / 23 | 19 / 240 / 26 |
| `ws` from npm as the server: the same | 26 / 142 / 87 | 22 / 94 / 67 |

They take about half of Node's memory. http2 copies the bytes of an answer twice on their way, which Node does not; `ws` takes the mask off in a loop in JavaScript.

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

An http2 answer of 100 KB costs the server 176 µs, Node 128; the client 172 and 212. Of the 176 the kernel has 66, machine code 53, and all of libc, copying included, 18: a copy less would save some 4 %. Flow control makes 2.5 rounds
of the event loop of each such answer, in Node too, and each round is what costs more here.

A server of WebSockets with compression has two streams of zlib for each. Making one more looked through all others for a free number: 5 µs with few, 250 µs with 40,000 open; now it takes the last number that was given back. A pair took 254 KB
after one short message, as the window and the chains were made at full length; they grow with what comes, and it takes 126 KB (Node 57 to 86, without garbage). The tables of the fixed codes, which short messages have, were built for
each block, and are constants now: a block of one letter is read in 1.3 µs, which were 4.3.
