# bode architecture

bode is a JavaScript engine plus (later) a Node.js 26–compatible runtime, written entirely
in Blood v0.0.22. This page covers how the engine fits together and the Blood details that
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
| `compiler.blood` | AST to bytecode: scopes, captures, destructuring, finally lowering |
| `value.blood` | `Value`, `PropKey`, `Prop`, `Kind`, `Obj`, the `Io` service bundle |
| `vm.blood` | `Vm` state, atoms, object model ([[Get]]/[[Set]]/[[DefineOwnProperty]]/…), errors |
| `convert.blood` | Abstract ops: ToNumber/ToString/ToPrimitive/equality/number formatting |
| `interp.blood` | Calls, frames, the `exec` loop, iterators, operators |
| `gc.blood` | Mark-sweep collector |
| `builtins.blood` | Realm setup, native dispatch, global functions, helpers for defining built-ins |
| `b_*.blood` | Built-in modules (object+function, array+error, string, number+boolean+symbol+math) |
| `proxy.blood` | Proxy exotic objects: the 13 traps with invariant checks, `Proxy`, `Proxy.revocable` |
| `bigint.blood` | BigInt heap (`vm.bigints`, cells of `std.bigint.BigInt`) and BigInt abstract ops |
| `b_bigint.blood` | `BigInt` constructor and prototype |
| `b_iterator.blood` | `Iterator` global, iterator helpers (native state machines, `Kind.IterHelper`) |
| `stubs.blood` | Placeholders for RegExp; replace them as features land |
| `main.blood` | CLI: `bode [--module] [--strict] file.js` |

## Values and heap

- `Value` is `Copy`: `Undef | Null | Bool | Num(f64) | Str(u32) | Sym(u32) | Obj(u32) | BigInt(u32) | Empty`.
  The u32 values index into `vm.strs`, `vm.syms`, `vm.objs` and `vm.bigints`. `Empty` is internal only: an array hole, a TDZ binding, or "done".
- Strings are UTF-16 (`JsStr { units: Vec<u16> }`). **Atoms** are interned strings and never
  freed, and they are usable as property keys. Well-known atoms `A_*` (vm.blood) are interned
  first, so each constant equals its id. Use `vm.intern_str("x")` for others.
- `PropKey = Atom(u32) | Sym(u32) | Idx(u32)`. A canonical array index always uses `Idx`. Use
  `vm.key_of_str` and `vm.to_property_key` to canonicalize.
- `Obj { kind, proto, props: Vec<Prop>, index (hash, built past 12 props), extensible, class }`.
  `Prop.flags` uses `F_WRITABLE|F_ENUMERABLE|F_CONFIGURABLE|F_ACCESSOR`. For an accessor,
  `value` is the getter and `setter` is the setter.
- `Kind` carries per-object state (Array dense `elems`+`len`, Closure, Native{id}, Bound, Env,
  Primitive wrapper, Error, Map data, iterators, Promise, Generator, Proxy, buffers, …).
  Arrays keep dense elements in `elems`. Sparse elements, or elements with non-default flags,
  go in `props`.
- Intrinsics live in `vm.intr[I_*]`. Use `vm.proto_of(I_X)` to get one as a `Value`.

## Exceptions

A JS `throw` is the Blood failure `Throw {}`, with the thrown value in `vm.exc`. Every
function that can run JS has the signature `needs { Io } fails { Throw }`. Create errors with
`fail vm.throw_type("msg")`, `throw_range`, `throw_syntax` or `throw_reference`.

## Interpreter

- Stack VM. Calling convention: `[callee, this, arg0..argN]` on `vm.stack`. Frame locals sit
  above the args. JS-to-JS calls push a `Frame` and do not recurse natively. Natives and
  `vm.call()` re-enter `run()` (the depth limit is 400 nested native levels).
- Try/catch uses a handler stack (`TryStart`/`TryEnd`). `run()` catches `Throw` from `exec`,
  unwinds to the nearest handler and resumes.
- `finally` compiles to completion records `[value, kind]` with per-site dispatch.
- **Scopes:** a binding is *captured* if its name appears inside any nested function. Captured
  bindings live in heap `Kind.Env` objects addressed by (hops, slot). All others live in frame
  registers. Top-level `var`/`function` declarations become properties of the global object.
  Top-level `let`/`const` go in `vm.global_lex`.
- Arrows capture `this`/`new_target` in the closure when created.

## Built-ins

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

## GC

Mark-sweep runs only at safepoints (calls, backward jumps, closure creation) once
`vm.allocs >= vm.gc_threshold`. Roots: the stack, frames, handlers, `vm.intr`, the global,
global lexicals, jobs, templates, generator saves and `vm.handles`. **A native that holds a
fresh object across a call into JS must push it onto `vm.handles`.** `invoke` truncates the
handles after the native returns.

## Generators, async functions and promises

`generator.blood` and `b_promise.blood`. A generator, async function or async generator body runs
in an ordinary frame whose `gen` field names its coroutine object (`Kind.Generator`). Suspending
(`GenStart`, `Yield`, `YieldRaw`, `Await`) detaches the frame, its operand-stack segment and its
handler entries into that object (indices relative to the segment) and makes `exec` return
`Empty`. `gen_resume` pushes them back above the current stack as an entry frame, pushes
`[received mode]` (0 next/fulfilled, 1 throw/rejected, 2 return) and runs a nested loop;
`ResumeMode` dispatches on the mode, and the compiled return path runs `finally` blocks via
`emit_exit` after `TrimStack` drops untracked expression temporaries. Async functions start
through `start_async_fn` (from `invoke`, never as an inline frame) so a throw out of the body
rejects the promise; `coroutine_continue` handles each outcome (await → subscribe with native
closures holding the coroutine in `data`; async generator yields settle the request queue).
Promise reactions are null-prototype records; the job queue (`vm.jobs`) is drained FIFO by
`run_jobs` after the script. The GC traces suspended frames through `mark_kind`.

## Testing

- `node tools/test262.mjs [dirs] [-v] [--failures] [--compare] [--save]` (Node 26). The runner
  prepends `assert.js`, `sta.js` and the includes, and runs sloppy and strict variants.
- `tests/test262/passing.txt` is the committed baseline. Run `--compare` before committing an
  engine change, and refresh the baseline with `--save` when the pass count goes up.
- `tests/smoke/*.js` holds quick hand-written checks.

## Blood details that are easy to get wrong

- No imports: use full dot paths. `let` bindings are mutable. Don't use `/* */` comments, and
  `test` is a keyword.
- Parameters are read borrows unless marked `mut`/`move`, and the call site must repeat it:
  `f(mut vm, move ast)`.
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
