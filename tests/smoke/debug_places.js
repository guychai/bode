'use strict';
// Where a debugger may stop, where breakpoints go, and what steps come by: all as V8 has it.
const inspector = require('inspector'), vm = require('vm');
const s = new inspector.Session();
s.connect();
let id;
const urls = new Map();
s.on('Debugger.scriptParsed', ({ params }) => { id = params.scriptId; urls.set(id, params.url); });
const ask = (method, params) => { let out; s.post(method, params, (err, r) => { out = err ? { error: err.message } : r; }); return out; };
ask('Debugger.enable');

// ---- places in small functions, by columns: r for a return, c for a call, d for `debugger`
const bodies = String.raw`
a;
a.x;
a.x.y;
a[p];
a["x"];
a(p);
a.x(p);
a.x(p, q, 1);
a?.(p.x);
a.x?.(p);
a.x?.();
new a(p);
a = p + q;
a += p.x;
a.x = p;
a.x = p.x;
a.x++;
!a;
-a;
typeof a.x;
a.x, p.y;
a, p;
f(a, p);
f(a, [p]);
g(a);
delete a.x;
return a;
return a.x;
return a + 1;
return a(p(q));
return null ?? a.x;
return !a;
return [a];
return [...a];
return [...a, p.x];
return {...a};
return {x: a.x};
return () => a;
return a ? p.x : q;
return ${'`${a.x}q`'};
return ${'`q${a.x}`'};
const b = a + 1; return b;
const b = a + 1; return b + 1;
const b = a + 1; b; return b;
let b = a + 1; b += 1; return b;
const b = a; return b;
const b = g(); return b.x;
const b = g(); return new b(b);
const b = a.x, c = b; return c;
const {x} = a; return x;
const {x: y} = a;
const {x: {y}} = a; return y;
const {x, ...y} = a;
const {...y} = a;
const {[p]: x} = a; return x;
const {x = 1} = a; return x;
const {x, y: [z]} = a; return z;
const [x, y] = a; return x;
let x; [x] = a;
let x; ({x} = a); return x;
let x; ({y: a.z} = p);
let x;
var x;
if (a) p.x;
if (a.x) return 1; else return a;
if (0) a.x;
if (1) a.x; else p.x;
if (a && p.x) q();
switch (a) { case 1: return a; default: return a.x }
switch (a.x) { case p: q(); break; case 2: q.y; }
while (a) a = a.x;
while (true) { return a }
do a--; while (a > 0);
for (let i = 0; i < a; i++) p(i);
for (;;) { if (a.x) break; }
for (;;a.x) break;
for (const x of a) p.y(x);
for (const x of a.b) { return x }
for (const [x] of a) x;
for (a.x of p);
for (const x in a) p[x];
try { a.x } catch (e) { e.x } finally { p.x }
throw a;
throw new Error(a.x);
l: for (const x of a) continue l;
{ let b = a.x; b.y; }
debugger; a.x;
with (a) { x }
const b = await a; return b;
await a.x; p.y;
const b = yield a.x; return b;
yield* a.x;
this.x = a; this.y = p;
const h = () => this.x; this.y = a;
return arguments[0];`.split('\n').filter(Boolean);
for (const body of bodies) {
  const kind = /\bawait\b/.test(body) ? ['async function', ''] : ['function', /\byield\b/.test(body) ? '*' : ''], code = `(${kind[0]}${kind[1]} f(a, p, q) { ${body} })`;
  vm.runInThisContext(code, { filename: 'body.js' });
  const from = code.indexOf('{ ') + 2, { locations } = ask('Debugger.getPossibleBreakpoints', { start: { scriptId: id, lineNumber: 0, columnNumber: from } });
  console.log(`${body.padEnd(60)} ${locations.filter((l) => l.columnNumber < code.length - 1).map((l) => `${l.columnNumber - from}${l.type?.[0] ?? ''}`).join(' ')}`);
}

// ---- breakpoints and steps
const program = `const o = { a: 1, b: { c: [1, 2, 3] }, get g() { return this.a + 1; }, m(x) { return x * this.a; } };
function add(x, y) { const s = x + y; return s; }
function inner(x) {
  const y = add(x, 1);
  if (y > 2 && x) return y;
  return add(y, y) - o.m(y);
}

function loops(n) {
  let sum = 0;
  for (let i = 0; i < n; i++) sum += i;
  for (const v of o.b.c) { sum += inner(v); }
  let i = 0;
  while (i < 2) { i++; if (i === 1) continue; }
  do i--; while (i > 0);
  return sum;
}
class A { constructor(v) { this.v = v; } get w() { return this.v; } static s(x) { return new A(x); } }
class B extends A { constructor(v) { super(v + 1); this.z = this.w; } sum() { return this.z + super.w; } }
function pick({ a, b: { c: [first] } }, d = add(1, 2)) { return first + a + d; }
function more(f, ...rest) { try { f(...rest); } catch (e) { return e.message; } finally { o.a = 1; } return [...rest, f?.name]; }
function* gen(x) { const y = yield x; yield* [y, 2]; return x; }
loops(2); new B(2).sum(); new A(1).w;
pick(o); more(add, 1); more(() => { throw new Error('no'); }, 1, 2);
const g = gen(1); g.next(); g.next(5); g.next();
`, lines = program.split('\n');
/** Runs the program, with `act` at each pause, and tells of the pauses. */
function run(name, act, before, text = program) {
  const seen = [];
  const hear = ({ params: { callFrames: [top], reason, hitBreakpoints } }) => {
    const { lineNumber, columnNumber } = top.location, value = top.returnValue;
    if (!urls.get(top.location.scriptId).startsWith('steps')) { ask('Debugger.resume'); return; }
    seen.push(`${hitBreakpoints.length ? 'hit ' : ''}${top.functionName}@${lineNumber + 1}:${columnNumber}${value ? `=${value.description ?? value.value}` : ''}`);
    act(seen.length);
  };
  const script = new vm.Script(`(function () {\n${text}})`, { filename: `steps ${name}.js`, lineOffset: -1 }), f = script.runInThisContext();
  before();
  s.on('Debugger.paused', hear);
  f();
  s.off('Debugger.paused', hear);
  console.log(`${name}:\n  ${seen.join(' ')}`);
}
const at = (lineNumber, columnNumber = 0) => ask('Debugger.setBreakpointByUrl', { url: urls.get(id), lineNumber, columnNumber });
const clear = ({ breakpointId }) => ask('Debugger.removeBreakpoint', { breakpointId });
let first;
// (behind a return that `finally` holds up, and behind `yield*`, V8 loses a step into: this program ends before that)
run('into', () => ask('Debugger.stepInto'), () => { first = at(0); }, program.replace(/ more\(\(\) =>[^]*/, '\n'));
clear(first);
run('over', () => ask('Debugger.stepOver'), () => { first = at(0); });
clear(first);
run('out', () => ask('Debugger.stepOut'), () => { first = at(1, 30); });
clear(first);
let all;
run('hits', () => ask('Debugger.resume'), () => { all = lines.map((_, l) => at(l)); console.log(all.map((b, l) => `${l + 1}->${b.locations?.map((x) => `${x.lineNumber + 1}:${x.columnNumber}`)}`).join(' ')); });
for (const b of all) if (b.breakpointId) clear(b);
for (const l of [0, 2, 3, 4, 8, 10, 11, 13, 16, 17, 18, 19, 20, 21, 23]) {
  const places = lines[l].split('').map((_, c) => { const b = at(l, c); if (b.breakpointId) clear(b); return b.locations?.map((x) => `${x.lineNumber + 1}:${x.columnNumber}`).join() ?? b.error; });
  console.log(`line ${l + 1}: ${places.map((p, c) => (p === places[c - 1] ? '' : `${c}->${p}`)).filter(Boolean).join(' ')}`);
}

// ---- code around all functions: of a script, and of a module
const loose = 'var t = 1;\n\nwhile (t > 0) {\n  if (t++ === 5) {\n    t = 0;\n  }\n}\nfunction f() {\n  return t;\n}\n\nf();\n// end\n';
const lined = (name) => console.log(name, `${loose}\n`.split('\n').map((_, l) => { const b = at(l); if (b.breakpointId) clear(b); return `${l + 1}->${b.locations?.map((x) => `${x.lineNumber + 1}:${x.columnNumber}`).join() ?? b.error}`; }).join(' '));
new vm.Script(loose, { filename: 'loose.js' }).runInThisContext();
lined('script');
import(`data:text/javascript,${encodeURIComponent(loose)}`).then(() => { lined('module'); });
