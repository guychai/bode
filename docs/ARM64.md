# Machine code on arm64

What bode does on arm64 without a JIT is in `ARCHITECTURE.md`, "Processors". This page is about the JIT: what of it depends on x86-64, what the second back end does about that, and what comes
after it. The figures of the trial are at the end.

## Where the seam is

The JIT has 35,000 lines in `src/jit_*.blood`. Two layers could be made anew for another processor:

1. **Behind `Asm`** (`src/jit_asm.blood`): the 170 methods that write an instruction each. The generators think in 16 registers, two operands, flags and a stack that calls push to, and each method makes
   of that what the processor has.
2. **Above it**: a layer of small operations without flags, with three operands and any number of registers, which all generators would have to be rewritten for.

The trial takes the first. Everything above stays one source, so a repair or a new idea for one processor is there for the other, and x86-64 code stays the same byte for byte. What it costs is
instructions that a generator for arm64 alone would not write: a move before an operation with two operands, an address computed apart, a comparison with 0 that x86-64 has for free. Where measuring
shows such a cost, `Asm` gets a method that says more (`imul_checked` is one: only who asks for the overflow pays for it), and a generator uses it on both.

Only `src/jit_asm_arm64.blood` knows arm64. `Asm`'s methods go there where `ARM64` is set, and as that is a constant, neither binary has anything of the other.

## What depends on x86-64

| | There | Here |
|---|---|---|
| **Registers** | 16, two of which are the stack and what C's frames use | each has one of the 31 (`ARM_G`), such that the first arguments of C are in x0 to x5 and those that C keeps are among x19 to x28. x9 to x17 are for what takes several instructions; x18 is left alone, as the platform may use it |
| **The result of C** | rax, where the generators want it | x0, which is rdi here: `call_c` and `leave_c` move it |
| **Doubles** | 16, none kept by C | v0 to v7 and v16 to v23, none kept either; v30 and v31 for steps between |
| **The stack** | rsp, 8 bytes at a time | the real one must be a multiple of 16 at each access. So rsp is x28, in a room of 16 KB that `enter_c` makes above the real one. C called from machine code has the real stack, below that room; a signal, too |
| **Calls** | push where they return to | the caller puts that on the stack itself, and calls with `bl`, so that the processor still guesses returns right |
| **Two operands** | `d = d op s` | the same, with `d` named twice. Three operands are for later |
| **Flags** | nearly all instructions set them, all with the same meaning | only comparisons and `adds`, `subs`, `ands` do, and the carry of a subtraction is the opposite. `Asm.flags` knows what they are of, translates each condition by that, and compares a result with 0 only when somebody asks |
| **Flags from afar** | true after a label, a call and a move | nobody knows what they are of there; `flags_of` says it in 17 places. Where that is forgotten the piece is not used, and `BODE_JIT=check` ends the program |
| **Conditions of doubles** | `ucomisd`: "equal" and "below" are true for NaN | `fcmp`: other bits; two conditions become two jumps, or one once NaN is out |
| **Addresses** | base + index × 1, 2, 4 or 8 + 32 bits | base + 12 bits × size, or base + index × 1 or size. The rest is computed in x16 and x17 |
| **Constants** | 32 bits in most instructions, 64 in a move | 12 bits to add, repeating patterns for `and`, `or`, `xor`; others take one to four instructions |
| **Division** | remainder with it; traps for 0 | no remainder (`msub`), no trap; the generators avoid both cases already |
| **Overflow of a product** | the flag | `smulh` and a comparison: `imul_checked` |
| **Double to integer** | the least integer for NaN and what does not fit | the largest one, and 0 for NaN: three instructions more make the same of it |
| **NaN** | the sign bit is set in one that comes of a calculation | it is not; cells take both |
| **Bits by number** | `bt`, `bts`, `btr`, `bsf` | shifts and `rbit`, `clz` |
| **Vectors** | SSE2: eight units or 16 bytes compared, one bit for each | the same with NEON; the bits take six instructions. Later: searches that ask only whether there is one (`shrn`) |
| **Jumps** | 32 bits of distance | 128 MB for plain ones and calls, which is more than there is memory for code; 1 MB for conditions, enough inside a piece. A condition to somewhere else jumps over a plain jump |
| **Changing a jump later** | its distance | only plain jumps are changed: for others the one at their label (`Asm.sites`) |
| **New code** | is seen by the processor | `dc cvau` by the address it was written at, `ic ivau` by that where it is run, barriers, `isb`: the end of `writer`, and `flush` where there is no second mapping |
| **Two mappings** | shared memory mapped twice | the same. A kernel with 39 bits of addresses may refuse the place for the second one; then there is one mapping, as `BODE_JIT=twinless` has it |
| **Pages** | 4 KB | by the kernel, `page_size()` |
| **Order of memory** | all writes in order | machine code belongs to one engine and reads nothing of others but flags that need no order; `Atomics` are functions in Blood |

Some machine code writes opcodes of x86-64 itself. That of WebAssembly does it by `Asm.rr`, `rm`, `rl` and their forms with a number behind (`rr_n`, `rm_n`), which arm64 translates; where it has one
instruction for several of x86-64, as for vectors, the generator asks for that one (`if ARM64` in `wasm_jit_simd.blood`). That for SHA-512 and for long numbers uses `vex`, and stays off there.

## How it is tested

- `node tools/asmtest.mjs` runs 1794 pieces of code, each method with many operands, on 60 sets of registers and memory, and compares registers, flags and memory with what x86-64 made of the same.
- `tools/smoketest.mjs`, also with `BODE_JIT=check`; `tools/jitfuzz.mjs` with all its kinds; test262 and Node's tests; `packagetest`.
- That x86-64 is as before: the bytes of machine code are compared (`BODE_JIT=map`), and the binary's speed.

## The figures of the trial

On GitHub's machines with arm64 (`ubuntu-24.04-arm`), 31 December 2026, with the build profile. Milliseconds:

| Loop | Interpreter | bode | Node |
|---|---|---|---|
| integers: `s = (s * 3 + i) \| 0`, 100 million times | 12,832 | 138 | 428 |
| doubles: `s = s * 0.999 + i / 3`, 50 million times | 5,399 | 180 | 122 |
| a sieve in a `Uint8Array` | 6,542 | 79 | 87 |
| 10 million small objects, and `fib(32)` | 3,827 | 165 | 78 |

Programs (`tools/bench/programs.mjs`, the least of five), in seconds of the processor and by the clock:

| | bode | Node |
|---|---|---|
| tsc | 0.95 / 0.95 | 1.22 / 0.60 |
| tsc, large | 3.97 / 3.97 | 3.42 / 1.88 |
| webpack | 2.58 / 2.48 | 2.53 / 1.44 |
| eslint, large | 1.20 / 1.20 | 1.67 / 0.87 |
| prettier, large | 1.89 / 1.89 | 1.82 / 0.97 |
| babel, large | 0.88 / 0.88 | 1.14 / 0.63 |
| all 16, Node against bode | | +22 % / -13 % |

So it is as on x86-64: the time of the processor is level with Node, while Node compiles and collects on other threads. What is slower by the clock has to be won for both processors at once.

**What it showed.** The seam behind `Asm` is enough. The generators had to say more in four things only: what the flags are of where several ways meet, where machine code begins and ends for C, which calls
are calls of C, and which products are asked for their overflow. Flags that nobody declared do no harm: the piece is not used, and `BODE_JIT=check` names the place.
Joining a copy with the operation behind it (`arm_from`), done in the back end alone, and conversions that need not say what does not fit (`to_int_fit`) were cheap to add; more of that kind is possible:

- constants of doubles, which take up to five instructions each time, from beside the code or kept in a register over a loop;
- `x | 0` of a double with `fjcvtzs`, where the processor has it (from ARMv8.3 on; the system says so);
- places in `vm` beyond 32 KB, which take an instruction more, moved nearer (they have 1 to 3 % of the time in machine code);
- machine code for the long numbers of RSA (2.3 times what Node takes). SHA needs none: Blood's own takes 1.0 to 1.3 times what Node's does.

**AES** (ECB, CBC, CTR, GCM) has the processor's instructions, `aese`, `aesd` and `pmull`, in the same generator as on x86-64 (`crypto_code.blood`). A round begins with its key there and ends with it
on x86-64, so `aes_rounds` has a loop of its own; keys, counters, chaining and the reduction of GHASH are the same source. The system says whether the instructions are there (`AT_HWCAP`).

**WebAssembly** has its machine code: the same generator, whose opcodes the back end translates. Milliseconds for six kinds of code, the least of five:

| | Interpreter | bode | Node |
|---|---|---|---|
| calls: `fib(32)` | 125 | 12 | 5.6 |
| calls through a table, 20 million | 578 | 83 | 26 |
| loads and stores of bytes, 26 million | 497 | 37 | 16 |
| doubles in memory, 16 million | 524 | 34 | 34 |
| vectors in memory, 20 million | 1,689 | 23 | 14 |
| a jump by a table and a remainder, 20 million | 502 | 64 | 18 |

Two things are not as on x86-64:

- *The stack.* A call pushes 8 bytes, and functions may call each other until the interpreter's stack is full, so 16 KB of room do not do. `Asm.enter_c_for` makes as much as the limit of the run allows
  (`WS_ROOM`), and calls of C have theirs below. `tests/smoke/wasm_deep.js` goes to the end of it.
- *Atomic loads of shared memory* are not in machine code. Writers hold the mutex of the memory; a reader without it could see an atomic word before what was written ahead of it. With such loads and a
  barrier on both sides of them, `tests/smoke/wasm_shared_order.js` counted up to 483 of these in five seconds; so that is no matter of theory.

**Tried, and taken out again: tags in registers.** A fifth of all instructions in the machine code of tsc and webpack only make constants, and 2 to 3 % make the tags that cells are compared with
(`0xFFF90006` takes two). With three of these tags in x25 to x27, which nothing else uses, each such comparison was one instruction instead of three. tsc, webpack, eslint, prettier and babel took as
long as before (+0.1 and +0.7 %, where the same binary twice differed by 0.2 %): the processor makes constants beside other work, and what looks like their time is that of the load before them. So fewer
instructions alone are no reason for a change here; what waits for memory or has no machine code at all is.

## What comes next

1. *Batch 13 has to be merged in.* This branch has batch 12. A trial had conflicts in 16 files, five of them generated. To be done there besides:
   - `src/v8_profile.blood` calls the system by the numbers of x86-64: 39, 186 and 297 (`getpid`, `gettid`, `rt_tgsigqueueinfo`) are 172, 178 and 240 on arm64;
   - `Asm.wide…` and `Asm.evex…` (32 bytes at once, for AES and for comparing texts) and the new `crypto_fine.blood` have to stay off there: `Vm.cpu_features` asks the processor by `cpuid`;
   - the new machine code for texts and tables (`jit_text.blood`, `jit_table.blood`) has to be tried with `asmtest`, `BODE_JIT=check` and `jitfuzz`: what the assembler does not know is not used, and named by the check.
2. *Machine code that is still missing:* the long numbers of RSA (2.3 times what Node takes), ChaCha20 (2.2), MD5 (2).
3. *Calls through a table, and jumps by one, in WebAssembly* take 3 to 3.5 times what Node takes.
