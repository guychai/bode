# Large programs: where the time goes

Taken on 2026-12-28 on a virtual machine with 4 processors that others used too, so times are CPU time and the least of several runs.
Node is 26. `tsc` checks a small project, `tsc-big` compiles the source of rxjs, `css` is sass, postcss and others together, `misc` a
handful of small libraries, the ones with `-big` work on the source of a large file.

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

## Parts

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
- **webpack** waits for its minifier, which runs in a worker: a process of its own that loads and warms up everything again.

## Tools

`BODE_JIT=log` ends each `jit: code` line with the bytes that are not exits, the exits made, those with code of their own and nanoseconds, and
says at the end how many exits were taken. `BODE_JIT=heat:N,side:N` changes when functions and exits are compiled.
