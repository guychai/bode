<img src="assets/icon.svg" width="64" height="64" alt="">

# bode

A JavaScript engine and Node.js-compatible runtime written from scratch in
[Blood](https://blood-lang.org). No V8, no QuickJS: the lexer, parser, bytecode
compiler, VM, garbage collector and built-ins are all Blood.

Correctness is measured against [test262](https://github.com/tc39/test262) for the
engine and, later, Node's own `test/` suite for the runtime.

## Status

Pre-alpha. Scripts with functions, closures, destructuring, iterators, try/finally,
getters/setters and the core built-ins (Object, Function, Array, String, Number,
Boolean, Symbol, Math, Error) run. Classes, generators, async, Proxy, BigInt, RegExp,
JSON, Map/Set, Promise and modules are not implemented yet.

## Build

```sh
blood build          # produces ./bode
./bode file.js
```

Created in [T3 Code](https://t3.codes).
