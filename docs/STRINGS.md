# Would strings of one byte per unit pay?

bode keeps two bytes for each code unit of a string. V8 keeps one when all units are below 256. Measured on 2026-12-27 on `feat/strings`, with a build that adds up the strings after each
collection, and counts what is made. **Answer: no, not now.** The gain is at most 3 % of the memory of a large program and less than that of the time of a server.

## Memory

At the end, after a collection. "Narrow" are strings with no unit above 255: half of their bytes is what one byte per unit would save.

| | Strings | Bytes of units | of them narrow | Entries of the table, 40 bytes each | Would save | of the process |
|---|---|---|---|---|---|---|
| `tsc` on a small file with Node's types | 80,600 | 28.0 MB | 22.0 MB | 6.8 MB | 11.0 MB | 360 MB: 3 % |
| `jsdom`, three pages with 400 rows | 118,700 | 6.5 MB | 6.3 MB | 5.6 MB | 3.2 MB | 257 MB: 1.2 % |
| Express after 2,500 requests | 30,600 | 1.4 MB | 1.3 MB | 3.4 MB | 0.7 MB | 105 MB: 0.6 % |

- 6 MB of what tsc holds are in strings with a unit above 255. Those would stay as they are, in V8 too.
- Room at the end of blocks is 2.2 MB for tsc and 2.7 MB for jsdom; the table is as large as the units of all short strings together. Short strings are the many (two thirds to
  85 % have at most 32 units), so what could be saved on them is in the 40 bytes of `JsStr` and the 64 bytes of the smallest block, not in the width of a unit.
- What makes tsc need 360 MB where Node needs 214 is not strings.

## Time

An Express request with JSON in and out makes 60 strings with 1,570 units together (without the JIT, where all are counted; joins of long texts and parts are not in it): 3.1 kB instead of 1.6. Strings, with all that makes, joins and sweeps them, are 3 % of the time of such a
request ([SERVERS.md](SERVERS.md)), and most of that is for the string, not for its units. Even if each unit were copied and looked at four times, at 16 bytes in a step,
that is well below 1 µs of 110.

## What it would take

- `JsStr.own` and `StrBuf.units` with a flag for the width; links, parts and buffers with halves of different widths.
- `vm.chars(s)` returns `[u16]`, and some 300 functions use it. Each needs a second version, or a copy with two bytes for each unit, and such copies could cost more than is gained
  where these functions run often (regular expressions, `JSON.parse`, the lexer).
- In machine code `text_units`, `copy_units`, comparing, hashing, searching, `charCodeAt`, case, order, joining and the whole of `jit_regexp.blood` for both widths; for all with two operands, four.

## Text memory in the order of its addresses

Tried on 2026-12-29 and dropped. Dead strings of up to 32 units kept their block, so that new ones next to each other lie next to each other: cutting pieces beside a million live
strings went from 70 to 43 ns each. Programs gained nothing (median without and with it): csv 1210 and 1342 ms, a cache 1184 and 1286, an index 706 and 718, short texts 295 and 274,
tsc 1.60 and 1.56 s. Free blocks in the order of their addresses would need an allocator of our own, as each block is a piece of `malloc` that lists of objects use as well.

## What would be worth more

1. Strings of up to 8 or 12 units inside `JsStr`: no block of 64 bytes and no `malloc` for most strings.
2. Not reading a source text into a string of its own next to the bytes of the file (tsc, `require`).
