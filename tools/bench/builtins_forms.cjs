// Runs the forms of tools/bench/builtins.mjs in one binary and prints nanoseconds of a call. `i` counts, `j` goes round 0 to 7, so that nothing is the same each time; results go to `to.v`.
'use strict';
const to = { v: 0 }, eight = (f) => Array.from({ length: 8 }, (_, k) => f(k));
class Point { constructor(x) { this.x = x; this.y = 2; this.z = 'z'; } get sum() { return this.x + this.y; } method() { return this.x; } }
const data = {
  to, Point,
  // texts: short, long, with blanks, with characters of two bytes; numbers: small, broken, large, as texts
  S: ['content-type', 'accept', 'x-forwarded-for', 'host', 'Cookie', 'user-agent', 'ETag', 'If-None-Match'], L: eight((k) => `${'some words of a text, '.repeat(10)}${k}`), W: eight((k) => `  blank ${k}  `), U: eight((k) => `grüße → ${k} 😀`),
  P: eight((k) => `/usr/lib/node_modules/thing${k}/index.js`), C: eight((k) => `a,b${k},c,d`), R: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
  N: [1, 20, 300, 4000, 5, 60, 700, 8000], F: eight((k) => k * 1.37 + 0.11), BN: eight((k) => 5e9 + k), NS: eight((k) => `${k * 17}`), FS: eight((k) => `${k}.25`), G: eight((k) => BigInt(k) + 5n),
  // lists: of small numbers, of 50, of texts, of objects, in each other, unsorted
  A: eight((k) => [k, 2, 3, 4, 5]), B: eight((k) => Array.from({ length: 50 }, (_, n) => n + k)), T: eight((k) => ['one', 'two', `three${k}`, 'four']), OL: eight((k) => [new Point(k), new Point(2), new Point(3)]),
  NE: eight((k) => [[k, 2], [3], 4, [5, [6]]]), X: eight((k) => [5, 3, k, 9, 1, 7, 2, 8]), XT: eight((k) => ['pear', 'fig', `plum${k}`, 'apple', 'kiwi']), EN: eight((k) => [['a', k], ['b', 2], ['c', 3]]),
  // objects: small, of a class, of 20 keys, frozen, with symbols
  O: eight((k) => ({ a: k, b: 'two', c: 3 })), I: eight((k) => new Point(k)), D: eight((k) => { const o = {}; for (let n = 0; n < 20; n++) o[`key${n}`] = n + k; return o; }), Z: eight((k) => Object.freeze({ a: k, b: 2, c: 3 })),
  Y: eight((k) => Symbol(`of ${k}`)), YO: eight((k) => ({ a: k, [Symbol.iterator]: null })), V: [undefined, null, 1, 'text', {}, [], true, 1.5],
  M: eight((k) => new Map([['content-type', k], ['accept', 2], ['host', 3], ['ETag', 4]])), MO: new Map(), SE: eight((k) => new Set(['content-type', 'accept', k])), SB: eight((k) => new Set([k, 2, 3, 99])), WM: new WeakMap(), WS: new WeakSet(),
  TA: eight((k) => Uint8Array.from({ length: 32 }, (_, n) => n + k)), FA: eight((k) => Float64Array.from({ length: 32 }, (_, n) => n * 1.5 + k)), AB: eight((k) => new ArrayBuffer(16 + k)), DV: new DataView(new ArrayBuffer(64)),
  J: eight((k) => JSON.stringify({ id: k, name: 'a product', price: 12.5, tags: ['x', 'y'] })), E: [/^[a-z-]+$/, /o/g, /(\w+)-(\w+)/, /x/y, /[A-Z]/i, /\s+/, /t$/, /,/g], DA: eight((k) => new Date(1.7e12 + k * 1e8)),
  q: [], q2: [], q3: [], m: new Map(), se: new Set(), o: {}, one: { a: 1 }, add: (a, b) => a + b, twice: (a) => a * 2, big: (a) => a > 3, by: (a, b) => a - b, none() {}, self() { return this; }, three: (a, b, c) => a + b + c,
};
for (const o of data.I) { data.MO.set(o, 1); data.WM.set(o, 1); data.WS.add(o); }

/** One line for each function: its name, and the ways in which it is called. */
const FORMS = `
(nothing) | i
(a list made) | [i, 2, 3, 4]
(an object made) | { a: i, b: 2 }
String | String(N[j]) | String(S[j]) | String(O[j].a) | String(Y[j])
new String | new String(S[j])
String.fromCharCode | String.fromCharCode(97 + j) | String.fromCharCode(97 + j, 98) | String.fromCharCode(97 + j, 98, 99, 100) | String.fromCharCode(97 + j, 98, 99, 100, 101, 102, 103, 104) | String.fromCharCode.apply(null, A[j]) | String.fromCharCode(0x2190 + j)
String.fromCodePoint | String.fromCodePoint(97 + j) | String.fromCodePoint(0x1f600 + j)
String.raw | String.raw\`a\${j}b\`
String#at | S[j].at(-1) | S[j].at(1)
String#charAt | S[j].charAt(0) | S[j].charAt(j) | U[j].charAt(6)
String#charCodeAt | S[j].charCodeAt(0) | L[j].charCodeAt(i & 63) | U[j].charCodeAt(6)
String#codePointAt | S[j].codePointAt(0) | U[j].codePointAt(10)
String#concat | S[j].concat('x') | S[j].concat('x', j)
String#endsWith | S[j].endsWith('e') | P[j].endsWith('.js') | P[j].endsWith('lib', 8)
String#includes | S[j].includes('-') | L[j].includes('words') | L[j].includes('zebra') | S[j].includes('e', 2)
String#indexOf | S[j].indexOf('-') | L[j].indexOf('some', 4) | P[j].indexOf('node_modules') | L[j].indexOf('zebra') | P[j].indexOf('/', 5)
String#lastIndexOf | P[j].lastIndexOf('/') | P[j].lastIndexOf('node_modules') | P[j].lastIndexOf('/', 8)
String#localeCompare | S[j].localeCompare('host') | S[j].localeCompare('host', 'en') | S[j].localeCompare('Host', undefined, { sensitivity: 'base' })
String#match | L[j].match(/zz/) | S[j].match(/^a/) | S[j].match(/(\\w+)-(\\w+)/) | C[j].match(/\\w/g)
String#matchAll | [...C[j].matchAll(/\\w/g)]
String#normalize | S[j].normalize() | U[j].normalize('NFC') | U[j].normalize('NFD')
String#padEnd | S[j].padEnd(20) | S[j].padEnd(20, '.')
String#padStart | NS[j].padStart(2, '0') | NS[j].padStart(8) | S[j].padStart(3)
String#repeat | '  '.repeat(j) | S[j].repeat(3) | ' '.repeat(40 + j)
String#replace | S[j].replace('-', '_') | C[j].replace(/,/g, ';') | L[j].replace(/zz/g, '') | L[j].replace(/some/g, 'x') | S[j].replace(/zz/g, '') | C[j].replace(/[a-c]/g, (c) => c + c) | S[j].replace(/(\\w+)-(\\w+)/, '$2-$1') | P[j].replace(/\\\\/g, '/')
String#replaceAll | L[j].replaceAll('some', 'x') | C[j].replaceAll(',', ';') | S[j].replaceAll('zz', '') | C[j].replaceAll(/,/g, ';')
String#search | S[j].search(/-/) | C[j].search(/d/)
String#slice | S[j].slice(1) | S[j].slice(0, 3) | S[j].slice(0, -1) | S[j].slice(-2) | L[j].slice(10, 14) | L[j].slice(10, 100) | L[j].slice(10) | S[j].slice(j, j + 1) | U[j].slice(0, 4)
String#split | C[j].split(',') | L[j].split(' ') | P[j].split('/') | S[j].split('') | C[j].split(/,/) | S[j].split('=') | C[j].split(',', 2)
String#startsWith | S[j].startsWith('x') | P[j].startsWith('/usr') | P[j].startsWith('lib', 5)
String#substr | S[j].substr(1) | S[j].substr(1, 2)
String#substring | S[j].substring(1) | S[j].substring(1, 3) | L[j].substring(10, 14) | L[j].substring(10, 100)
String#toLowerCase | S[j].toLowerCase() | R[j].toLowerCase() | L[j].toLowerCase() | U[j].toLowerCase()
String#toUpperCase | S[j].toUpperCase() | R[j].toUpperCase() | L[j].toUpperCase() | U[j].toUpperCase()
String#toLocaleLowerCase | S[j].toLocaleLowerCase()
String#toLocaleUpperCase | S[j].toLocaleUpperCase()
String#toString | S[j].toString()
String#valueOf | S[j].valueOf()
String#trim | S[j].trim() | W[j].trim() | L[j].trim()
String#trimStart | W[j].trimStart()
String#trimEnd | W[j].trimEnd() | S[j].trimEnd()
String#isWellFormed | S[j].isWellFormed() | U[j].isWellFormed()
String#toWellFormed | S[j].toWellFormed() | U[j].toWellFormed()
String#anchor | S[j].anchor('a')
String#@@iterator | [...S[j]] | S[j][Symbol.iterator]()
Array | Array(3) | []
new Array | new Array(j) | new Array(j, 2, 3)
Array.from | Array.from(A[j]) | Array.from(SE[j]) | Array.from({ length: 5 }, (_, k) => k) | Array.from(M[j].keys()) | Array.from(A[j], twice)
Array.isArray | Array.isArray(A[j]) | Array.isArray(V[j]) | Array.isArray(O[j])
Array.of | Array.of(j, 2, 3)
Array#at | A[j].at(-1) | A[j].at(1)
Array#concat | A[j].concat(T[j]) | A[j].concat(i) | [].concat(A[j]) | A[j].concat() | [].concat(A[j], T[j])
Array#copyWithin | B[j].copyWithin(0, 1)
Array#entries | A[j].entries() | [...A[j].entries()]
Array#every | A[j].every((a) => a < 9) | OL[j].every((a) => a.x < 99)
Array#fill | A[j].slice().fill(0) | new Array(5).fill(j) | q2.fill(1, 0, 3)
Array#filter | A[j].filter((a) => a > 3) | OL[j].filter((a) => a.x > 2) | T[j].filter(Boolean)
Array#find | A[j].find((a) => a === 4) | OL[j].find((a) => a.x === 3)
Array#findIndex | A[j].findIndex((a) => a === 4)
Array#findLast | A[j].findLast((a) => a === 3)
Array#findLastIndex | A[j].findLastIndex((a) => a === 3)
Array#flat | NE[j].flat() | NE[j].flat(2) | A[j].flat() | NE[j].flat(Infinity)
Array#flatMap | A[j].flatMap((a) => [a, a]) | A[j].flatMap((a) => a)
Array#forEach | A[j].forEach((a) => { to.w = a; }) | B[j].forEach((a) => { to.w = a; }) | OL[j].forEach((a, k) => { to.w = k; })
Array#includes | A[j].includes(4) | T[j].includes('four') | T[j].includes('none') | B[j].includes(99)
Array#indexOf | A[j].indexOf(4) | T[j].indexOf('four') | OL[j].indexOf(one) | B[j].indexOf(99)
Array#join | T[j].join(',') | B[j].join(',') | T[j].join('') | A[j].join(',') | T[j].join() | T[j].join('\\n')
Array#keys | [...A[j].keys()]
Array#lastIndexOf | A[j].lastIndexOf(2)
Array#map | A[j].map((a) => a + 1) | B[j].map((a) => a + 1) | OL[j].map((a) => a.x) | T[j].map((a, k) => a + k) | T[j].map(String)
Array#pop | (q3.push(i), q3.pop()) | (B[j].push(i), B[j].pop())
Array#push | q3.push(i) > 20 && (q3.length = 0) | (q.length > 500 && (q.length = 0), q.push(i)) | (q.length > 500 && (q.length = 0), q.push(i, 2, 3)) | (q.length > 500 && (q.length = 0), q.push(...A[j]))
Array#reduce | A[j].reduce((a, b) => a + b, 0) | A[j].reduce((a, b) => a + b) | OL[j].reduce((a, b) => a + b.x, 0)
Array#reduceRight | A[j].reduceRight((a, b) => a + b, 0)
Array#reverse | A[j].slice().reverse() | B[j].reverse()
Array#shift | (q3.push(i), q3.shift()) | (B[j].push(i), B[j].shift()) | [i, 2, 3, 4].shift()
Array#slice | A[j].slice() | B[j].slice() | A[j].slice(1) | A[j].slice(1, 3) | B[j].slice(0, 20) | A[j].slice(-1)
Array#some | A[j].some((a) => a > 9) | OL[j].some((a) => a.x === 3)
Array#sort | X[j].slice().sort((a, b) => a - b) | XT[j].slice().sort() | OL[j].slice().sort((a, b) => a.x - b.x) | X[j].slice().sort()
Array#splice | [i, 2, 3, 4].splice(1, 1) | [i, 2, 3, 4].splice(1, 0, 9) | [i, 2, 3, 4].splice(1, 2, 8, 9) | [i, 2, 3, 4].splice(1) | [i, 2, 3, 4].splice(0, 2)
Array#toLocaleString | A[j].toLocaleString()
Array#toReversed | A[j].toReversed()
Array#toSorted | X[j].toSorted((a, b) => a - b)
Array#toSpliced | A[j].toSpliced(1, 1)
Array#toString | T[j].toString()
Array#unshift | (q3.length > 9 && (q3.length = 0), q3.unshift(i)) | [i, 2, 3, 4].unshift(1, 2)
Array#values | A[j].values() | [...A[j].values()]
Array#with | A[j].with(1, i)
Object | Object(O[j]) | Object(N[j])
new Object | new Object()
Object.assign | Object.assign({}, O[j]) | Object.assign({}, O[j], one) | Object.assign(o, O[j]) | Object.assign({ d: 1 }, D[j])
Object.create | Object.create(null) | Object.create(Point.prototype) | Object.create(I[j], { a: { value: 1, enumerable: true } })
Object.defineProperties | Object.defineProperties({}, { a: { value: i }, b: { value: 2 } })
Object.defineProperty | Object.defineProperty({}, 'a', { value: i }) | Object.defineProperty({}, 'a', { value: i, enumerable: true, configurable: true, writable: true }) | Object.defineProperty({}, 'a', { enumerable: true, get: none })
Object.entries | Object.entries(O[j]) | Object.entries(D[j]) | Object.entries(I[j])
Object.freeze | Object.freeze({ a: i, b: 2 }) | Object.freeze([i, 2]) | Object.freeze(Z[j])
Object.fromEntries | Object.fromEntries(EN[j]) | Object.fromEntries(M[j])
Object.getOwnPropertyDescriptor | Object.getOwnPropertyDescriptor(O[j], 'a') | Object.getOwnPropertyDescriptor(O[j], 'zz') | Object.getOwnPropertyDescriptor(Point.prototype, 'sum')
Object.getOwnPropertyDescriptors | Object.getOwnPropertyDescriptors(O[j])
Object.getOwnPropertyNames | Object.getOwnPropertyNames(O[j]) | Object.getOwnPropertyNames(Point.prototype) | Object.getOwnPropertyNames(A[j])
Object.getOwnPropertySymbols | Object.getOwnPropertySymbols(O[j]) | Object.getOwnPropertySymbols(YO[j])
Object.getPrototypeOf | Object.getPrototypeOf(O[j]) | Object.getPrototypeOf(I[j]) | Object.getPrototypeOf(A[j])
Object.groupBy | Object.groupBy(A[j], (a) => (a > 2 ? 'x' : 'y'))
Object.hasOwn | Object.hasOwn(O[j], 'a') | Object.hasOwn(D[j], S[j])
Object.is | Object.is(N[j], 20) | Object.is(S[j], 'host')
Object.isExtensible | Object.isExtensible(O[j])
Object.isFrozen | Object.isFrozen(O[j]) | Object.isFrozen(Z[j]) | Object.isFrozen(A[j])
Object.isSealed | Object.isSealed(O[j]) | Object.isSealed(Z[j])
Object.keys | Object.keys(O[j]) | Object.keys(I[j]) | Object.keys(D[j]) | Object.keys(A[j]) | Object.keys({ a: i }).length
Object.preventExtensions | Object.preventExtensions({ a: i })
Object.seal | Object.seal({ a: i })
Object.setPrototypeOf | Object.setPrototypeOf({ a: i }, Point.prototype) | Object.setPrototypeOf({ a: i }, null) | Object.setPrototypeOf(I[j], Point.prototype)
Object.values | Object.values(O[j]) | Object.values(D[j])
Object#hasOwnProperty | O[j].hasOwnProperty('a') | Object.prototype.hasOwnProperty.call(O[j], 'a') | Object.prototype.hasOwnProperty.call(D[j], S[j]) | Object.prototype.hasOwnProperty.call(A[j], j)
Object#isPrototypeOf | Point.prototype.isPrototypeOf(I[j])
Object#propertyIsEnumerable | O[j].propertyIsEnumerable('a') | Object.prototype.propertyIsEnumerable.call(YO[j], Symbol.iterator)
Object#toLocaleString | O[j].toLocaleString()
Object#toString | Object.prototype.toString.call(V[j]) | Object.prototype.toString.call(O[j]) | Object.prototype.toString.call(DA[j]) | I[j].toString()
Object#valueOf | O[j].valueOf()
Object#get __proto__ | O[j].__proto__
Object#set __proto__ | ({ a: i }).__proto__ = Point.prototype
Object#__defineGetter__ | ({}).__defineGetter__('a', none)
Object#__lookupGetter__ | I[j].__lookupGetter__('sum')
Number | Number(NS[j]) | Number(N[j]) | Number(FS[j]) | Number(S[j])
new Number | new Number(j)
Number.isFinite | Number.isFinite(F[j])
Number.isInteger | Number.isInteger(N[j]) | Number.isInteger(F[j])
Number.isNaN | Number.isNaN(F[j])
Number.isSafeInteger | Number.isSafeInteger(BN[j])
Number.parseFloat | Number.parseFloat(FS[j])
Number.parseInt | Number.parseInt(NS[j], 10)
Number#toExponential | F[j].toExponential(2)
Number#toFixed | F[j].toFixed(2) | F[j].toFixed() | N[j].toFixed(2)
Number#toPrecision | F[j].toPrecision(3)
Number#toString | N[j].toString() | N[j].toString(16) | F[j].toString() | i.toString() | F[j].toString(36) | BN[j].toString(36)
Number#valueOf | N[j].valueOf()
Number#toLocaleString | N[j].toLocaleString() | F[j].toLocaleString('en')
Boolean | Boolean(V[j]) | Boolean(N[j])
new Boolean | new Boolean(j)
Boolean#toString | (j > 3).toString()
Boolean#valueOf | (j > 3).valueOf()
Symbol | Symbol() | Symbol(S[j])
Symbol.for | Symbol.for(S[j])
Symbol.keyFor | Symbol.keyFor(Y[j])
Symbol#toString | Y[j].toString()
Symbol#get description | Y[j].description
Symbol#valueOf | Y[j].valueOf()
Reflect.apply | Reflect.apply(add, null, [i, 2]) | Reflect.apply(add, O[j], A[j])
Reflect.construct | Reflect.construct(Point, [i]) | Reflect.construct(Point, A[j], Point)
Reflect.defineProperty | Reflect.defineProperty({}, 'a', { value: i })
Reflect.deleteProperty | Reflect.deleteProperty({ a: i }, 'a') | Reflect.deleteProperty(O[j], 'zz')
Reflect.get | Reflect.get(O[j], 'a') | Reflect.get(I[j], 'sum', I[j])
Reflect.getOwnPropertyDescriptor | Reflect.getOwnPropertyDescriptor(O[j], 'a')
Reflect.getPrototypeOf | Reflect.getPrototypeOf(I[j])
Reflect.has | Reflect.has(O[j], 'a') | Reflect.has(D[j], S[j])
Reflect.isExtensible | Reflect.isExtensible(O[j])
Reflect.ownKeys | Reflect.ownKeys(O[j]) | Reflect.ownKeys(YO[j]) | Reflect.ownKeys(D[j])
Reflect.preventExtensions | Reflect.preventExtensions({ a: i })
Reflect.set | Reflect.set(o, 'a', i) | Reflect.set(O[j], 'a', i, O[j])
Reflect.setPrototypeOf | Reflect.setPrototypeOf({ a: i }, Point.prototype)
JSON.parse | JSON.parse(J[j]) | JSON.parse(NS[j]) | JSON.parse('"text"')
JSON.stringify | JSON.stringify(O[j]) | JSON.stringify(S[j]) | JSON.stringify(D[j]) | JSON.stringify(N[j]) | JSON.stringify(O[j], null, 2) | JSON.stringify(I[j], (k, v) => v)
new RegExp | new RegExp('^a+$') | new RegExp(S[j], 'g') | new RegExp(E[j])
RegExp.escape | RegExp.escape(P[j])
RegExp#exec | /(\\w+)-(\\w+)/.exec(S[j]) | /^x/.exec(S[j]) | (E[1].lastIndex = 0, E[1].exec(S[j]))
RegExp#test | /^[a-z-]+$/.test(S[j]) | /^x/.test(S[j]) | (E[7].lastIndex = 0, E[7].test(C[j]))
RegExp#toString | E[j].toString()
RegExp#compile | E[3].compile('x', 'y')
RegExp#get flags | E[j].flags
RegExp#get global | E[j].global
RegExp#get ignoreCase | E[j].ignoreCase
RegExp#get multiline | E[j].multiline
RegExp#get source | E[j].source
RegExp#get sticky | E[j].sticky
RegExp#get unicode | E[j].unicode
RegExp#@@replace | /,/g[Symbol.replace](C[j], ';')
new Map | new Map() | new Map(EN[j]) | new Map(M[j])
Map.groupBy | Map.groupBy(A[j], big)
Map#get | M[j].get('host') | M[j].get(S[j]) | MO.get(I[j]) | M[j].get('none')
Map#set | M[j].set('host', i) | (m.size > 500 && m.clear(), m.set(i, i)) | new Map().set('a', i)
Map#has | M[j].has('host') | M[j].has(S[j]) | MO.has(O[j])
Map#delete | (M[j].set('x', 1), M[j].delete('x')) | M[j].delete('none')
Map#clear | (m.set(1, 1), m.clear())
Map#entries | [...M[j].entries()] | M[j].entries()
Map#forEach | M[j].forEach((v) => { to.w = v; })
Map#keys | [...M[j].keys()] | M[j].keys().next().value
Map#values | [...M[j].values()] | M[j].values().next()
Map#get size | M[j].size
Map#getOrInsert | M[j].getOrInsert('host', 1)
Map#getOrInsertComputed | M[j].getOrInsertComputed('host', none)
Map#@@iterator | [...M[j]]
new Set | new Set() | new Set(T[j]) | new Set(SE[j])
Set#has | SE[j].has('host') | SE[j].has(S[j]) | SB[j].has(j)
Set#add | SE[j].add('accept') | (se.size > 500 && se.clear(), se.add(i)) | new Set().add(i)
Set#delete | (SE[j].add('x'), SE[j].delete('x')) | SE[j].delete('none')
Set#clear | (se.add(1), se.clear())
Set#entries | [...SE[j].entries()]
Set#forEach | SE[j].forEach((v) => { to.w = v; })
Set#values | [...SE[j].values()] | SE[j].values().next().value
Set#get size | SE[j].size
Set#@@iterator | [...SE[j]]
Set#union | SE[j].union(SB[j])
Set#intersection | SB[j].intersection(SB[0])
Set#difference | SB[j].difference(SB[0])
Set#symmetricDifference | SB[j].symmetricDifference(SB[0])
Set#isSubsetOf | SB[j].isSubsetOf(SB[0])
Set#isSupersetOf | SB[j].isSupersetOf(SB[0])
Set#isDisjointFrom | SB[j].isDisjointFrom(SE[j])
new WeakMap | new WeakMap()
WeakMap#get | WM.get(I[j]) | WM.get(O[j])
WeakMap#set | WM.set(I[j], i)
WeakMap#has | WM.has(I[j]) | WM.has(O[j])
WeakMap#delete | WM.delete(O[j])
WeakSet#has | WS.has(I[j]) | WS.has(O[j])
WeakSet#add | WS.add(I[j])
WeakSet#delete | WS.delete(O[j])
Math.abs | Math.abs(-F[j]) | Math.abs(N[j] - 50)
Math.atan2 | Math.atan2(F[j], 2)
Math.ceil | Math.ceil(F[j])
Math.clz32 | Math.clz32(N[j])
Math.cos | Math.cos(F[j])
Math.cbrt | Math.cbrt(F[j])
Math.exp | Math.exp(F[j])
Math.floor | Math.floor(F[j]) | Math.floor(N[j] / 3)
Math.fround | Math.fround(F[j])
Math.hypot | Math.hypot(F[j], 2)
Math.imul | Math.imul(N[j], 31)
Math.log | Math.log(F[j])
Math.log10 | Math.log10(F[j])
Math.log2 | Math.log2(F[j])
Math.max | Math.max(N[j], 50) | Math.max(F[j], 2, 3) | Math.max(...B[j]) | Math.max.apply(null, A[j])
Math.min | Math.min(N[j], 50) | Math.min(F[j], 2, 3) | Math.min(...B[j])
Math.pow | Math.pow(F[j], 2) | Math.pow(2, j)
Math.random | Math.random()
Math.round | Math.round(F[j])
Math.sign | Math.sign(F[j])
Math.sin | Math.sin(F[j])
Math.sqrt | Math.sqrt(F[j])
Math.tan | Math.tan(F[j])
Math.trunc | Math.trunc(F[j])
BigInt | BigInt(N[j]) | BigInt(NS[j])
BigInt.asIntN | BigInt.asIntN(64, G[j])
BigInt.asUintN | BigInt.asUintN(64, G[j])
BigInt#toString | G[j].toString() | G[j].toString(16)
parseInt | parseInt(NS[j], 10) | parseInt(NS[j]) | parseInt(NS[j], 16) | parseInt(F[j])
parseFloat | parseFloat(FS[j]) | parseFloat(N[j])
isNaN | isNaN(F[j]) | isNaN(S[j])
isFinite | isFinite(F[j])
encodeURIComponent | encodeURIComponent(S[j]) | encodeURIComponent(W[j]) | encodeURIComponent(U[j])
decodeURIComponent | decodeURIComponent(S[j]) | decodeURIComponent('a%20b%C3%BC')
encodeURI | encodeURI(P[j])
decodeURI | decodeURI(P[j])
escape | escape(W[j])
unescape | unescape('a%20b')
new Function | new Function('a', 'return a')
Function#apply | add.apply(null, A[j]) | self.apply(O[j]) | (function () { return add.apply(this, arguments); })(i, 2)
Function#bind | add.bind(null) | add.bind(null, i) | self.bind(O[j])()
Function#call | add.call(null, i, 2) | self.call(O[j])
Function#toString | add.toString() | Point.toString()
Function#@@hasInstance | Point[Symbol.hasInstance](I[j]) | I[j] instanceof Point
new Date | new Date() | new Date(1.7e12 + i) | new Date('2024-05-06T07:08:09Z') | new Date(2024, j, 5) | new Date(DA[j])
Date.now | Date.now()
Date.parse | Date.parse('2024-05-06T07:08:09.123Z')
Date.UTC | Date.UTC(2024, j, 5)
Date#getTime | DA[j].getTime()
Date#valueOf | DA[j].valueOf() | +DA[j]
Date#getFullYear | DA[j].getFullYear()
Date#getMonth | DA[j].getMonth()
Date#getDate | DA[j].getDate()
Date#getHours | DA[j].getHours()
Date#getTimezoneOffset | DA[j].getTimezoneOffset()
Date#getUTCFullYear | DA[j].getUTCFullYear()
Date#setTime | DA[j].setTime(1.7e12 + i)
Date#toISOString | DA[j].toISOString()
Date#toJSON | DA[j].toJSON()
Date#toString | DA[j].toString()
Date#toUTCString | DA[j].toUTCString()
Date#toLocaleString | DA[j].toLocaleString() | DA[j].toLocaleString('en', { month: 'short' })
new Error | new Error('x') | new TypeError('x', { cause: 1 })
Error.captureStackTrace | Error.captureStackTrace({})
Error.isError | Error.isError(O[j])
Error#toString | Error.prototype.toString.call(O[j])
new ArrayBuffer | new ArrayBuffer(16)
ArrayBuffer.isView | ArrayBuffer.isView(TA[j]) | ArrayBuffer.isView(O[j])
ArrayBuffer#slice | AB[j].slice(0, 8)
ArrayBuffer#get byteLength | AB[j].byteLength
new DataView | new DataView(AB[j])
DataView#getUint8 | DV.getUint8(j)
DataView#getUint32 | DV.getUint32(j, true)
DataView#getFloat64 | DV.getFloat64(j, true)
DataView#setUint8 | DV.setUint8(j, i)
DataView#setUint32 | DV.setUint32(j, i, true)
DataView#setFloat64 | DV.setFloat64(j, i, true)
new Uint8Array | new Uint8Array(16) | new Uint8Array(A[j]) | new Uint8Array(AB[j]) | new Uint8Array(AB[j], 1, 4) | new Uint8Array(TA[j])
Uint8Array.fromBase64 | Uint8Array.fromBase64('YWJjZA==')
Uint8Array.fromHex | Uint8Array.fromHex('00ff')
Uint8Array#toBase64 | TA[j].toBase64()
Uint8Array#toHex | TA[j].toHex()
new Float64Array | new Float64Array(4)
TypedArray.from | Uint8Array.from(A[j])
TypedArray.of | Uint8Array.of(j, 2)
TypedArray#at | TA[j].at(-1)
TypedArray#copyWithin | TA[j].copyWithin(0, 4)
TypedArray#every | TA[j].every((a) => a < 99)
TypedArray#entries | [...TA[j].entries()]
TypedArray#fill | TA[j].fill(j) | FA[j].fill(0)
TypedArray#filter | TA[j].filter((a) => a > 9)
TypedArray#find | TA[j].find((a) => a > 9)
TypedArray#forEach | TA[j].forEach((a) => { to.w = a; })
TypedArray#includes | TA[j].includes(200)
TypedArray#indexOf | TA[j].indexOf(200) | FA[j].indexOf(-1)
TypedArray#join | TA[j].join(',')
TypedArray#map | TA[j].map((a) => a + 1) | FA[j].map((a) => a + 1)
TypedArray#reduce | TA[j].reduce((a, b) => a + b, 0)
TypedArray#reverse | TA[j].reverse()
TypedArray#set | TA[j].set(TA[j + 1 & 7]) | TA[j].set(A[j]) | TA[j].set(A[j], 4)
TypedArray#slice | TA[j].slice() | TA[j].slice(1, 9)
TypedArray#some | TA[j].some((a) => a > 200)
TypedArray#sort | TA[j].sort() | FA[j].sort((a, b) => a - b)
TypedArray#subarray | TA[j].subarray(1) | TA[j].subarray(1, 9)
TypedArray#toString | TA[j].toString()
TypedArray#values | [...TA[j].values()]
TypedArray#with | TA[j].with(1, 2)
TypedArray#get length | TA[j].length
TypedArray#get byteLength | TA[j].byteLength
TypedArray#get byteOffset | TA[j].byteOffset
TypedArray#get buffer | TA[j].buffer
TypedArray#get @@toStringTag | TA[j][Symbol.toStringTag]
Atomics.load | Atomics.load(TA[j], 1)
Atomics.store | Atomics.store(TA[j], 1, i)
Atomics.add | Atomics.add(TA[j], 1, 1)
Atomics.compareExchange | Atomics.compareExchange(TA[j], 1, 0, 1)
Iterator.from | Iterator.from(A[j]).next()
Iterator#map | A[j].values().map((a) => a + 1).toArray()
Iterator#filter | A[j].values().filter((a) => a > 2).toArray()
Iterator#take | A[j].values().take(2).toArray()
Iterator#drop | A[j].values().drop(2).toArray()
Iterator#reduce | A[j].values().reduce((a, b) => a + b, 0)
Iterator#toArray | A[j].values().toArray() | M[j].keys().toArray()
Iterator#forEach | A[j].values().forEach((a) => { to.w = a; })
Iterator#some | A[j].values().some((a) => a > 9)
Iterator#find | A[j].values().find((a) => a > 3)
ArrayIterator#next | A[j].values().next()
new Proxy | new Proxy(O[j], {})
`;
const forms = [];
for (const line of FORMS.trim().split('\n')) {
  // (`||` is no end of a form)
  const [name, ...ways] = line.split(/ \| /);
  for (const way of ways) forms.push([name, way]);
}
module.exports = { forms, data, one: (way) => Function(...Object.keys(data), `'use strict'; return (i) => { const j = i & 7; return (${way}); };`)(...Object.values(data)) };

if (require.main === module) {
  const [part, parts, ms, ...wanted] = process.argv.slice(2), now = performance.now.bind(performance), got = {};
  forms.filter(([name, way], k) => k % Number(parts) === Number(part) && (wanted.length === 0 || wanted.some((w) => name.startsWith(w) || way === w))).forEach(([name, way]) => {
    try {
      const run = Function(...Object.keys(data), `'use strict'; return (n) => { for (let i = 0; i < n; i++) { const j = i & 7; to.v = (${way}); } };`)(...Object.values(data));
      // machine code for it, and a collection or two: the first time that memory is used costs more than all else. Then as many rounds as take `ms`
      for (let k = 0, from = now(); k < 1000 && (k < 8 || now() - from < 25); k++) run(300);
      let n = 300, t = 0;
      for (;;) { const from = now(); run(n); t = now() - from; if (t > ms || n > 1e8) break; n = Math.ceil(n * Math.min(20, Math.max(1.3, 1.2 * ms / Math.max(t, 1e-3)))); }
      // (the mean: the least would be what it costs while nothing is collected)
      for (let k = 0; k < 3; k++) { const from = now(); run(n); t += now() - from; }
      got[`${name}|${way}`] = t * 1e6 / n / 4;
    } catch (e) { got[`${name}|${way}`] = `${e}`; }
  });
  process.stdout.write(JSON.stringify(got));
}
