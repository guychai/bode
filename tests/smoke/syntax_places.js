'use strict';
// Where errors of syntax are said to be, and what they are called: the column, how much is underlined, and the message, as V8 has them; then
// the columns of names that are not defined. What is expected is what Node prints.
const vm = require('node:vm');
const programs = `
let abc; class abc{}
let abc; async function abc(){}
let abc; function* abc(){}
function abc(){} let abc
let abcdef; {{ var abcdef }}
let require; let require
const module = 1
function module(){}; let module
class exports{}
let arguments; let arguments
if (1) let abc
if (1) let [abc]=1
if (1) let {abc}=1
if (1) let
while (0) let abc
if (1) const abc=1
label: class A{}
label: function* f(){}
label: async function f(){}
if (1) async function f(){}
"use strict"; if (1) function f(){}
"use strict"; label: function f(){}
let {a,b}
let [abc] ; 1
const {a}; 
const a, b=1
var {a}
for (const a;;);
for (const a, b of c);
for (var a, b of c);
for (var a, b in c);
for (let a=1 in c);
for (const a=1 of c);
for (var a=1 of c);
for (let a=1,b=2 of c);
for (let of a);
for (let.x of a);
for (async of a);
for (a+b of c);
for (f() in c);
for (1 of c);
for ({a:1} of c);
({get a(b){}})
({get   a(b, c){}})
({set a(){}})
({set a(b,c){}})
({set a(...b){}})
class A{get a(b){}}
class A{set a(){}}
class A{static set a(...b){}}
({a=1})
({a=1, b:2})
({b:2, a = 1})
({a=1}).x
-1 ** 2
typeof a ** 2
!a ** b ** c
-(1) ** 2
x?.y=1
x?.y++
++x?.y
x?.[1] = 2
x?.y.z = 2
[x?.y] = 1
delete x?.y = 1
new x?.y()
x?.y\`a\`
import.meta = 1
1++
--1
[a+b] = 1
({a:b+c} = 1)
[...a, b] = 1
[...a,] = 1
({...a, b} = 1)
({...{a}} = 1)
"use strict"; arguments = 1
"use strict"; eval++
"use strict"; ({eval} = 1)
"use strict"; ({eval=1} = 1)
"use strict"; function f(a,b,a){}
"use strict"; implements
"use strict"; let static
"use strict"; interface = 1
"use strict"; function package(){}
"use strict"; "\\01"
"use strict"; 08
"\\01"; "use strict"
function f(){"\\01"; "use strict"}
"use strict"; delete (abc)
"use strict"; delete ((abc))
super.x
super()
({m(){super()}})
function f(){super.x}
class A { #a; #a }
class A { #a; get #a(){} }
class A { get #a(){} get #a(){} }
class A { #constructor }
class A { constructor }
class A { constructor=1 }
class A { static prototype }
class A { static prototype(){} }
class A { get constructor(){} }
class A { *constructor(){} }
class A { async constructor(){} }
class A { "constructor"(){} constructor(){} }
class A { delete #a }
class A { #a; m(){ delete this.#a } }
class A { #a; m(){ delete this?.#a } }
class A { #a; m(){ #a } }
class A { #a; m(){ 1 + #a in x } }
#abc in x
#abc
class A { a b }
class
class {}
class A
class A {
class A { x = arguments }
class A { static { await } }
class A { static { return } }
class A { static { arguments } }
class A { static async *#x }
switch(1){default:default:}
switch(1){case 1: default: case 2: default: 3}
switch(1){foo}
({a:b.c})=>1
([a.b])=>1
(...a,b)=>1
(...a,)=>1
(a,...b=1)=>1
({a, ...b, c}={})
({...a=1}={})
let {...{a}}={}
let {...a=1}={}
let {a:b.c}={}
let [a.b]=[]
let {"a"}={}
let {1}={}
let {a b}={}
function f(a.b){}
function f(1){}
function f(...a,b){}
function f(...a=1){}
function f(...a,){}
function f(a,,b){}
f()=>1
f(a)=>1
(a)=>{}=>1
=>1
for ((a+b) of b);
for ((a,b) of c);
(a+b)++
++(a+b)
++a++
a++ ++
true++
function(){} = 1
{a} += 1
await a = 1
class A{ #constructor(){} }
class A{ static #constructor }
class A{ get #constructor(){} }
class A{ static constructor(){} constructor(){} constructor(){} }
class A{ async *constructor(){} }
class A{ static async prototype(){} }
class A{ static get prototype(){} }
class A{ get 'constructor'(){} }
class A{ set constructor(a){} }
class A{ #a; #a(){} }
class A{ m(){ delete this.b.#a } #a }
class A{ m(){ delete this?.b.#a } #a }
class A{ m(){ (#a) } #a }
#a = 1
"use strict"; "\\8"
"use strict"; "\\012"
"\\8"; "use strict"
"use strict"; \`\\01\`
\`\\01\`
\`\\xg\`
"\\xg"
"\\u{110000}"
"use strict"; 010
"use strict"; 09
"use strict"; 1 + 010
010n
0_1
1_
1__2
0x
0xg
0b
/a
/[
/a/x
/a/gg
/(?<a>.)(?<a>.)/
/(?<a/
/a**/
/[b-a]/
/\\u{110000}/u
/{1}/
/a{2,1}/
/(?:/
/)/
/\\k<a>/u
else
if
if (a) else
if a
for a
for (a b
for (a of b, c);
for (let a of b, c);
for (let a b;;);
for await (a of b);
do a while (b)
try {} 
try {} catch (a, b) {}
try {} catch () {}
try {} catch (a = 1) {}
throw;
return
break
break;
break a
continue a
a: { continue a }
while(1) { function f(){ break } }
while(1) (()=>{ continue })
switch(1){case 1: continue}
debugger 1
var ;
var a = ;
var if
var a.b
let a, a
let a; { var a }
let a, b, a
let let
let [let] = 1
const let = 1
import a from 'b'
import 'a'
import {a} from 'b'
import * as a from 'b'
export default 1
export {a}
export const a = 1
import()
import.meta
import.foo
import.meta.url
new import('a')
new import.meta
import('a', 'b', 'c')
import(...a)
new.foo
new.target
()=>new.target
async function f(){ function g(){ await 1 } }
async function f(){ await }
async function f(a = await 1){}
async function f(await){}
async function f(){ var await }
await 1
await a
if (await a) 1
function* f(){ function g(){ yield 1 } }
function* f(){ var yield }
function* f(a = yield 1){}
`;
for (const code of programs.split('\n').filter(Boolean)) {
  let r = 'fine';
  try { new vm.Script(code); } catch (e) {
    const lines = e.stack.split('\n'), caret = lines.find((l) => /^\s*\^+$/.test(l));
    r = caret === undefined ? `${lines[0]} ${e.message}` : `${caret.indexOf('^')} ${caret.trim().length} ${e.message}`;
  }
  console.log(code, '|', r);
}

const names = `
X
1; X
return  X
const q = X
let p, q = X
var q; q = X
throw X
if ( X) 1
while ( X) 1
do 1; while ( X)
for (; X;) 1
for (;; X) 1
for ( const k of X) 1
switch ( X) {}
X.a
X()
new X
1 + X
X + 1
f( X)
[X]
[1, X]
({a: X})
({[X]: 1})
\`a\${X}\`
typeof X, X
(() => X)()
(() => { X })()
class A extends X {}
class A { [X]() {} }
class A { static a = X }
[...X]
({...X})
X = X
X++
X?.a
a: X
{ X }
try { X } finally {}
with (X) {}
`;
for (const code of names.split('\n').filter(Boolean)) {
  const f = () => {}; // eslint-disable-line no-unused-vars
  try { new Function('f', `${code}`)(f); console.log(code, '| fine'); } catch (e) { console.log(code, '|', e.message, /<anonymous>:(\d+:\d+)/.exec(e.stack)?.[1]); }
}
