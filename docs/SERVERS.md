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
