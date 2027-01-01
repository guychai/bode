#!/usr/bin/env node
// Differential fuzzing of the parser, against Node: random pieces of all of JavaScript's syntax, most of them damaged, as scripts, strict scripts, modules, bodies of functions,
// `eval` in all kinds of places, and JSON. Is it accepted, and if not, which error comes, and where?
//
//   node tools/syntaxfuzz.mjs [--damage N] and the options of tools/fuzz_cases.mjs
//
// --damage says how many changes a source gets at most (0 to 3 by default). Nothing is run, only parsed.
import { Random, compare, option } from './fuzz_cases.mjs';

const damage = Number(option('--damage', 3));
const NAMES = ['a', 'b', 'c', 'x', 'y', 'f', 'arguments', 'eval', 'let', 'yield', 'await', 'async', 'of', 'static', 'get', 'set', 'undefined', 'enum', 'implements', 'package', 'using', 'accessor', 'as', 'from', 'new', 'target', 'meta', 'this', 'constructor', '__proto__', 'prototype', '\\u0061', 'l\\u0065t', '\\u{79}ield', 'ａ', 'ⅷ', '𠮷', 'NaN', 'defer', 'source', 'type'];
const PLAIN = ['a', 'b', 'c', 'x', 'y', 'f', 'g', 'o'];
const LITERALS = ['0', '1', '1.5', '.5', '5.', '1e3', '1e', '1e+', '0x1f', '0x', '0b101', '0b2', '0o17', '0o8', '017', '08', '09.5', '08e1', '1_000', '1__0', '1_', '0_1', '1n', '01n', '1.5n', '0xfn', '1_0n', '3in []', '"s"', "'t'", '"\\x41"', '"\\x4"', '"\\u{1F600}"', '"\\u{110000}"', '"\\u12"', '"\\07"', '"\\8"', '"\\0"', '"\\08"', '"a\\\nb"', '"a\nb"', '"\u2028"', '"use strict"', 'null', 'true', 'false',
  '/a/g', '/a/gg', '/a/gimsuyd', '/a/uv', '/[/', '/(/', '/a**/', '/(?<n>a)\\k<n>/', '/(?<n>a)(?<n>b)/', '/(?<n>a)|(?<n>b)/', '/\\u{1}/u', '/\\u{/u', '/{1}/', '/a{2,1}/', '/[b-a]/', '/\\p{L}/u', '/\\p{Foo}/u', '/[[a]--b]/v', '/(?i:a)/', '/(?i-i:a)/', '/\\1(a)/', '/\\1/u', '/(?<=a)*/', '/(?=a)*/', '/(?=a)*/u', '/\\c/u', '/[\\d-z]/u', '/]/u', '/a\n/', '/=/', '/[/]/', '`t`', '`a${1}b`', '`${`${2}`}`', '`\\u{`', '`\\07`', 'f`\\u{`', '`a', '#p in o', 'this', 'super', 'new.target', 'import.meta', 'import("a")', 'import("a", {})', 'import()', 'import.source("a")', 'import.defer("a")'];
const BINARY = ['+', '-', '*', '/', '%', '**', '==', '!=', '===', '!==', '<', '>', '<=', '>=', '<<', '>>', '>>>', '&', '|', '^', '&&', '||', '??', ',', ' in ', ' instanceof '];
const ASSIGN = ['=', '+=', '-=', '**=', '&&=', '||=', '??=', '>>>=', '/='];
const TOKENS = ['(', ')', '[', ']', '{', '}', ';', ',', '.', '?.', '...', '=>', '=', '==', '+', '++', '--', '-', '!', '~', '*', '**', '/', '?', ':', '??', '||', '&&', '#a', '#', '@', '\\', '`', '${', '"', "'", '\n', '/*', '*/', '//', '<!--', '-->', '\u2028', '\u00a0', '\ufeff', '\0', '\ud83d', '0', '1n', '"use strict";', 'async', 'await', 'yield', 'function', 'function*', 'class', 'extends', 'super', 'static', 'get', 'set', 'let', 'const', 'var', 'using', 'if', 'else', 'for', 'while', 'do', 'break', 'continue', 'return', 'throw', 'try', 'catch', 'finally', 'switch', 'case', 'default', 'with', 'new', 'delete', 'typeof', 'void', 'in', 'of', 'instanceof', 'this', 'null', 'debugger', 'import', 'export', 'from', 'as', 'enum', 'eval', 'arguments', 'a', 'b', 'target', 'meta', '=>{}', '()=>', '{}', '[]'];

class Source {
  constructor(r, module) { this.r = r; this.module = module; this.depth = 0; }
  name() { return this.r.chance(0.8) ? this.r.of(PLAIN) : this.r.of(NAMES); }
  many(f, least, most, between = ', ') { return Array.from({ length: least + this.r.int(most - least + 1) }, () => f.call(this)).join(between); }
  /** One of the ways, or something small when it is deep enough. */
  deeper(ways, small) { if (this.depth > 5 || (this.depth > 2 && this.r.chance(0.4))) return small(); this.depth++; const t = this.r.of(ways)(); this.depth--; return t; }
  key() { const r = this.r; return r.of([() => this.name(), () => this.name(), () => r.of(['"k"', '1', '1.5', '1n', '"constructor"', '"__proto__"', '"prototype"', '#p', '#q', '#constructor', 'constructor', 'prototype', 'if', 'class', 'get', 'set', 'static', 'async']), () => `[${this.expr()}]`])(); }
  literal() { return this.r.chance(0.7) ? this.r.of(['0', '1', '"s"', 'null', '/a/g', '`t`', 'this', '1n', '[]', '{}']) : this.r.of(LITERALS); }
  target() { return this.deeper([() => this.name(), () => this.name(), () => `${this.name()}.${this.key()}`, () => `${this.name()}[${this.expr()}]`, () => this.pattern(), () => `(${this.target()})`, () => this.r.of(['f()', 'a?.b', 'super.x', 'this', '1', 'new.target', 'import.meta', '`t`', '(a, b)', 'a.#p', '{}', '[]', '({})', '([a])', 'a++', '-a'])], () => this.name()); }
  pattern() {
    const one = () => `${this.r.chance(0.7) ? this.name() : this.deeper([() => this.pattern()], () => 'a')}${this.r.chance(0.3) ? ` = ${this.expr()}` : ''}`, rest = () => (this.r.chance(0.2) ? `${this.r.chance(0.9) ? ', ' : ''}...${this.r.chance(0.8) ? this.name() : this.pattern()}${this.r.chance(0.1) ? ',' : ''}${this.r.chance(0.05) ? ' = 1' : ''}` : '');
    return this.r.chance(0.5) ? `[${this.many(() => (this.r.chance(0.1) ? '' : one()), 0, 3)}${rest()}]` : `{ ${this.many(() => (this.r.chance(0.5) ? this.name() + (this.r.chance(0.3) ? ` = ${this.expr()}` : '') : `${this.key()}: ${one()}`), 0, 3)}${rest()} }`;
  }
  params() { return `(${this.many(() => (this.r.chance(0.7) ? this.name() : this.pattern()) + (this.r.chance(0.2) ? ` = ${this.expr()}` : ''), 0, 3)}${this.r.chance(0.1) ? `, ...${this.name()}` : ''}${this.r.chance(0.05) ? ',' : ''})`; }
  body() { return `{ ${this.r.chance(0.12) ? '"use strict"; ' : ''}${this.many(this.statement, 0, 2, '\n')} }`; }
  member() {
    const r = this.r, s = r.chance(0.25) ? 'static ' : '';
    return r.of([() => `${s}${r.of(['', '', 'get ', 'set ', 'async ', '*', 'async *', 'async\n'])}${this.key()}${this.params()} ${this.body()}`, () => `${s}${this.key()}${r.chance(0.6) ? ` = ${this.expr()}` : ''}${r.of([';', ';', '\n', ' '])}`, () => `static ${this.body()}`, () => `constructor${this.params()} { ${r.of(['super();', '', 'super.x;', 'return 1;'])} }`, () => 'accessor x = 1;', () => ';'])();
  }
  klass(name) { return `class ${name}${this.r.chance(0.3) ? ` extends ${this.r.chance(0.6) ? this.name() : this.expr()}` : ''} { ${this.many(this.member, 0, 4, ' ')} }`; }
  property() { const r = this.r; return r.of([() => this.name(), () => `${this.key()}: ${this.expr()}`, () => `...${this.expr()}`, () => `${r.of(['', 'get ', 'set ', 'async ', '*', 'async *'])}${this.key()}${this.params()} ${this.body()}`, () => `${this.name()} = ${this.expr()}`, () => `__proto__: ${this.expr()}`])(); }
  expr() {
    const r = this.r, e = () => this.expr();
    return this.deeper([() => this.name(), () => this.literal(), () => `${e()}${r.of(BINARY)}${e()}`, () => `${e()} ${r.of(BINARY)} ${e()}`, () => `${this.target()} ${r.of(ASSIGN)} ${e()}`, () => `(${e()})`, () => `${r.of(['!', '-', '+', '~', 'typeof ', 'void ', 'delete ', '++', '--', 'await ', 'yield ', 'yield* ', 'new ', 'async ', '...'])}${e()}`,
      () => `${this.target()}${r.of(['++', '--', '\n++'])}`, () => `${e()} ? ${e()} : ${e()}`, () => `${e()}${r.of(['.', '?.', '\n.'])}${this.key()}`, () => `${e()}${r.of(['', '?.'])}[${e()}]`, () => `${e()}${r.of(['', '', '?.'])}(${this.many(() => (r.chance(0.1) ? '...' : '') + e(), 0, 3)})`, () => `new ${e()}(${this.many(e, 0, 2)})`, () => `${e()}\`t\${${e()}}\``,
      () => `[${this.many(() => (r.chance(0.1) ? '' : r.chance(0.15) ? `...${e()}` : e()), 0, 3)}]`, () => `({ ${this.many(this.property, 0, 3)} })`, () => `{ ${this.many(this.property, 0, 3)} }`, () => `${r.of(['', 'async ', 'async\n'])}${r.chance(0.5) ? this.params() : this.name()}${r.of([' ', ' ', '\n'])}=> ${r.chance(0.5) ? this.body() : e()}`,
      () => `${r.of(['function', 'function*', 'async function', 'async function*'])} ${r.chance(0.5) ? this.name() : ''}${this.params()} ${this.body()}`, () => this.klass(r.chance(0.5) ? this.name() : ''), () => r.of(['super()', 'super.a', 'super[a]', 'new.target', 'import.meta', 'import("a")', '#p in a', 'a.#p', 'a?.#p', 'new import("a")', 'async () => await 1', 'new a?.b()', '-1 ** 2', '(-1) ** 2', 'a ?? b || c', 'a\n/b/g', 'delete a.#p', 'delete (a)', '() => {} || a', 'a => {}\n(1)', 'let[0]', 'async (x) \n => x', '({a = 1})', '({a = 1}) => 1', '({a = 1} = 1)', '(a, ...b)', '(...a) => 1', '()', '(a,)', '(a,) => 1', '[...a, ] = b', '[...a = 1] = b', '({...{a}} = {})', '({...a.b} = {})', '({ __proto__: 1, "__proto__": 2 })', '({ __proto__: a, __proto__: b } = {})'])], () => (r.chance(0.6) ? r.of(PLAIN) : this.literal()));
  }
  declared() { return `${this.r.chance(0.7) ? this.name() : this.pattern()}${this.r.chance(0.7) ? ` = ${this.expr()}` : ''}`; }
  statement() {
    const r = this.r, e = () => this.expr(), s = () => this.statement();
    const ways = [() => `${e()};`, () => `${e()}\n`, () => `${r.of(['var', 'let', 'const', 'let', 'using', 'await using', 'let\n'])} ${this.many(this.declared, 1, 2)};`, () => `if (${e()}) ${s()}${r.chance(0.4) ? ` else ${s()}` : ''}`, () => `for (${r.of(['var ', 'let ', 'const ', '', 'using ', 'await using '])}${r.chance(0.7) ? this.name() : this.target()} ${r.of(['of', 'in', 'of', '= 0 in', 'o\\u0066'])} ${e()}) ${s()}`,
      () => `for ${r.of(['', 'await '])}(${r.of(['let ', 'var ', '', 'async '])}${this.name()} of ${e()}) ${s()}`, () => `for (${r.chance(0.5) ? `let ${this.declared()}` : e()}; ${e()}; ${e()}) ${s()}`, () => `while (${e()}) ${s()}`, () => `do ${s()} while (${e()})${r.of([';', '', '\n'])}`, () => `{ ${this.many(s, 0, 3, '\n')} }`, () => `${this.name()}: ${s()}`, () => `break${r.of(['', ' a', '\na'])};`, () => `continue${r.of(['', ' a'])};`, () => `return ${r.chance(0.6) ? e() : ''};`,
      () => `throw${r.of([' ', '\n'])}${e()};`, () => `try ${this.body()} ${r.of([() => `catch (${r.chance(0.7) ? this.name() : this.pattern()}) ${this.body()}`, () => `catch ${this.body()}`, () => `finally ${this.body()}`, () => ''])()}`, () => `switch (${e()}) { ${this.many(() => `${r.chance(0.8) ? `case ${e()}` : 'default'}: ${s()}`, 0, 3, ' ')} }`, () => `with (${e()}) ${s()}`, () => `${r.of(['function', 'function*', 'async function', 'async function*'])} ${this.name()}${this.params()} ${this.body()}`,
      () => `${this.klass(this.name())}`, () => 'debugger;', () => ';', () => r.of(['<!-- html', '--> html', '/* a\n */ --> b', '// c', '/* c */', '#!/x', '"use strict";', "'use strict'\n", 'a: a: ;', 'if (1) function f() {}', 'while (0) function f() {}', 'a: function f() {}', 'a: function* f() {}', 'if (1) let\n{}', 'let let = 1;', 'for (let of a);', 'for (let.x in a);', 'for (async of a);', 'for (async of => 1;;);', 'for (let a, b of c);', 'for (var i = 0 in {});', 'await: 1;', 'yield: 1;', 'enum a {}', 'var a; let a;', 'let a; var a;', 'let a; { var a; }', 'function f() {} let f;', 'try {} catch (a) { let a; }', 'try {} catch (a) { var a; }', 'try {} catch ([a]) { var a; }', 'using a;', 'await using a = 1;', 'for (using of of of);', 'for (using x of []);', 'switch (1) { case 1: let a; case 2: let a; }'])];
    if (this.module || r.chance(0.03)) ways.push(() => r.of([() => `import ${r.of(['a', '* as a', '{ a }', '{ a as b, c }', '{ default as a }', '{ "s" as a }', '{ default }', 'a, { b }', 'a, * as b', '{}', 'defer * as a', 'source a', 'a, b', '{ eval }', '{ "s" }', '{ if }'])} from ${r.of(["'m'", "'m' with { type: 'json' }", "'m' with { a: 1 }", "'m' with { a: 'b', a: 'c' }", 'm', "'m' assert {}"])};`, () => "import 'm';", () => `export ${r.of(['{ a }', '{ a as b }', '{ a as "s" }', '{ "s" as a }', "{ a } from 'm'", "* from 'm'", "* as a from 'm'", "* as 's' from 'm'", 'default 1', 'default function () {}', 'default class {}', 'default async () => {}', 'const a = 1', 'function f() {}', 'let a, b', 'class A {}', 'var a', '{ if }', "{ if } from 'm'", 'default let', 'a', 'default var a', '{ a as "\\ud800" }', 'using a = b', 'async function f() {}', 'default async function () {}', "{ 'a' } from 'm'", '{ a, a }', 'default a, b'])};`])());
    return this.deeper(ways, () => `${e()};`);
  }
}
/** Rough tokens, enough to damage a text between them. */
const SPLIT = /[\p{ID_Start}$_\\][\p{ID_Continue}$\u200c\u200d\\]*|\d[\w.]*|\s+|=>|\.\.\.|\?\.|[-+*/%&|^!=<>?]+|[^]/gu;
function harm(r, text) {
  const t = text.match(SPLIT) ?? [''], i = r.int(t.length), j = r.int(t.length);
  switch (r.int(8)) {
    case 0: case 1: t.splice(i, 1); break;
    case 2: case 3: t.splice(i, 0, r.of(TOKENS), r.chance(0.5) ? ' ' : ''); break;
    case 4: t[i] = r.of(TOKENS); break;
    case 5: [t[i], t[j]] = [t[j], t[i]]; break;
    case 6: t.splice(i, 0, t[j]); break;
    default: t.length = i; break;
  }
  return t.join('');
}
function json(r) {
  const v = (d) => r.of([() => r.of(['0', '-0', '1.5', '1e5', '-', '01', '.5', '1.', '1e', '+1', '"a"', '"\\u0041"', '"\\x"', '"\\u12"', '"\t"', "'a'", 'true', 'nul', 'NaN', 'undefined', '""', '"\u2028"', '123456789012345678901234567890', '-1E-400', '1e400'])(), ...(d < 4 ? [() => `[${Array.from({ length: r.int(4) }, () => v(d + 1)).join(r.of([',', ', ', ' ,\n']))}]`, () => `{${Array.from({ length: r.int(4) }, () => `${r.of(['"a"', '"b"', '"__proto__"', '"0"', 'a', '1', '""'])}${r.of([':', ' : ', ':'])}${v(d + 1)}`).join(',')}}`] : [])].map((f) => (typeof f === 'function' ? f : () => f)))();
  let t = '';
  try { t = String(v(0)); } catch { t = '['; }
  for (let i = r.int(3); i > 0; i--) t = harm(r, t);
  return t;
}
const HEAD = String.raw`
const vm = require('node:vm');
globalThis.parse = (kind, text) => {
  let v = 'ok';
  try {
    switch (kind) {
      case 'script': new vm.Script(text, { filename: 'F' }); break;
      case 'module': new vm.SourceTextModule(text, { identifier: 'F' }); break;
      case 'function': new Function(text); break;
      case 'async': (async () => {}).constructor(text); break;
      case 'generator': (function* () {}).constructor(text); break;
      case 'agenerator': (async function* () {}).constructor(text); break;
      case 'params': new Function(text, ''); break;
      case 'compile': vm.compileFunction(text, ['a', 'b'], { filename: 'F' }); break;
      case 'json': v = JSON.stringify(JSON.parse(text)); break;
      case 'regexp': new RegExp(...text); break;
      // nothing of the text is run: what stands before it throws first
      case 'eval': (0, eval)('throw 0;' + text); break;
      case 'eval strict': (function () { 'use strict'; eval('throw 0;' + text); })(); break;
      case 'eval method': ({ m() { eval('throw 0;' + text); } }).m(); break;
      case 'eval field': new (class { #p = 1; a = eval('throw 0;' + text); })(); break;
      case 'eval params': (function (a = eval('throw 0;' + text)) {})(); break;
      case 'eval arrow': (function () { (() => { eval('throw 0;' + text); })(); })(); break;
      case 'eval let': (function () { let a = 1; const b = 2; { let c; eval('throw 0;' + text); } })(); break;
      case 'eval constructor': new (class extends Object { constructor() { eval('throw 0;' + text); super(); } })(); break;
    }
  } catch (e) {
    if (e === 0) return log.push('"ok"');
    // the place: the first line of the stack and the marks below the source
    const stack = String(e?.stack).split('\n'), at = /^(F|evalmachine\.<anonymous>|undefined):(\d+)$/.test(stack[0]) ? ' ' + stack[0] + ' ' + stack[2] : '';
    return log.push((e?.name ?? '?') + '<' + e?.message + at + '>');
  }
  log.push(JSON.stringify(v));
};`;
const KINDS = ['script', 'script', 'script', 'script', 'module', 'module', 'function', 'async', 'generator', 'agenerator', 'params', 'compile', 'json', 'eval', 'eval strict', 'eval method', 'eval field', 'eval params', 'eval arrow', 'eval let', 'eval constructor'];
function sources(seed, cases) {
  const r = new Random(seed), list = [];
  while (list.length < cases) {
    const kind = r.of(KINDS), s = new Source(r, kind === 'module');
    let text = kind === 'json' ? json(r) : kind === 'params' ? s.params().slice(1, -1) : (r.chance(0.1) ? '"use strict";\n' : '') + s.many(s.statement, 1, 3, '\n');
    if (text.length > 3000) continue;
    if (kind !== 'json') for (let i = r.int(damage + 1); i > 0; i--) text = harm(r, text);
    list.push(`parse(${JSON.stringify(kind)}, ${JSON.stringify(text)})`);
  }
  return list;
}
/** Where bode keeps to the standard, or to test262, and V8 does not: whether it is that, by the kind and the text of the source and what Node and bode say. */
const OK = '"ok"', strict = (kind, t) => ['module', 'eval strict', 'eval field', 'eval constructor'].includes(kind) || /use strict|\bclass\b/.test(t), STAYS = [
  ['`import defer` is there, which V8 does not have yet', (k, t, a, b) => b === OK && /\bdefer\b/.test(t) && /^SyntaxError<Unexpected (identifier 'defer'|token '\*')/.test(a)],
  ['a call is no target of an assignment in strict code (test262: assignmenttargettype/direct-callexpression)', (k, t, a, b) => a === OK && strict(k, t) && /[)`]/.test(t) && /^SyntaxError<Invalid left-hand side/.test(b)],
  ['`new import(…)` is an error also with a property behind it (test262: no-new-call-expression-prop-access)', (k, t, a, b) => a === OK && /\bnew\s+import\b/.test(t) && b.startsWith('SyntaxError<Cannot use new with import')],
  ['no `return` in a static block, also behind a field (test262: static-init-invalid-return)', (k, t, a, b) => a === OK && /\bstatic\b[^]*\breturn\b/.test(t) && b.startsWith('SyntaxError<Illegal return statement')],
  ['`arguments` may be a label in a class (test262: static-init-arguments-label)', (k, t, a, b) => b === OK && /\barguments\s*:/.test(t) && a.startsWith("SyntaxError<'arguments' is not allowed in class field")],
  ['`await` is a name in the value of a static field of a script, as V8 has it for other fields (the grammar: Initializer[+In, ~Yield, ~Await])', (k, t, a, b) => b === OK && k !== 'module' && /\bstatic\b[^]*=[^]*\bawait\b/.test(t) && a.startsWith('SyntaxError<Unexpected reserved word')],
  ['`await` is no parameter in a static block, also beside a pattern (the grammar: ClassStaticBlockStatementList[+Await])', (k, t, a, b) => a === OK && /\bstatic\s*\{[^]*\bawait\b[^]*=>/.test(t) && b.startsWith('SyntaxError<Unexpected reserved word')],
  ['`eval` in a parameter declares no `arguments`, also in a block or as an async function (test262: eval-code/direct/func-decl-no-pre-existing-arguments-bindings-are-present)', (k, t, a, b) => a === OK && k === 'eval params' && b.startsWith("SyntaxError<Identifier 'arguments' has already been declared")],
];
const stays = (source, node, bode) => { const [kind, text] = JSON.parse(`[${source.slice('parse('.length, -1)}]`); return STAYS.find(([, is]) => is(kind, text, node, bode))?.[0]; };
await compare({ name: 'syntaxfuzz', sources, head: HEAD, flags: ['--experimental-vm-modules'], stays });
