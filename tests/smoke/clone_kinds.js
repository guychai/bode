// Copies and messages of values that are not plain data: errors, regular expressions, objects for primitive values, lists with holes, buffers with their views, large BigInts.
'use strict';
const v8 = require('v8'), util = require('util'), { MessageChannel, receiveMessageOnPort } = require('worker_threads');
const show = (v) => util.inspect(v, { depth: 9, showHidden: false, breakLength: 200 }).replace(/\n\s+at .*/g, '');
const { port1, port2 } = new MessageChannel();
const sent = (v) => { port1.postMessage(v); return receiveMessageOnPort(port2).message; };
const attempt = (f) => { try { return f(); } catch (e) { return `${e.name}: ${e.message}`; } };
const flags = (o) => Reflect.ownKeys(o).map((k) => { const d = Object.getOwnPropertyDescriptor(o, k); return `${String(k)}:${'value' in d ? 'v' : 'g'}${+!!d.writable}${+d.enumerable}${+d.configurable}`; }).join(' ');

const at = (e, stack = 'S') => { e.stack = stack; return e; };
class Mine extends RangeError { get name() { return 'Mine'; } }
class Plain extends Error {}
const circle = at(new Error('circle')); circle.cause = { again: circle };
const shared = new ArrayBuffer(16); new Uint8Array(shared).fill(7);
const sparse = [1, 2, 3]; delete sparse[1]; sparse.length = 6;
const named = [1, , 3]; named.x = 1;
const last = /b/gy; last.lastIndex = 5;
const values = {
  number: new Number(-0), nan: Object(NaN), string: new String('a\u{1f600}'), empty: new String(''), yes: new Boolean(true), no: new Boolean(false), big: Object(-(1n << 130n)),
  boxedWithMore: Object.assign(new Number(1), { more: 2 }),
  hole: [1, , 3], holes: [, , 'x', , { a: [, 1] }], sparse, length: new Array(5), far: Object.assign([], { 100000: 1 }), named,
  regexp: /a\/[/]\n+b/dgimsuy, sets: /[\p{L}--[a-z]]/v, empties: new RegExp(''), line: new RegExp('\n/'), last,
  error: at(new Error('x')), none: at(new Error()), typed: at(new TypeError('t', { cause: 1 })), undef: at(new RangeError('u', { cause: undefined })), all: at(new AggregateError([1], 'a')), mine: at(new Mine('m')), plain: at(new Plain('p')),
  named2: at(Object.assign(new Error('n'), { name: 'SyntaxError', code: 'E' })), text: at(new Error('wide \u{4e00}'), 'wide \u{4e01}'), noStack: at(new Error('n'), undefined), oddStack: at(new Error('n'), 5),
  deleted: (() => { const e = at(new Error('d')); delete e.stack; delete e.message; return e; })(), oddMessage: at(Object.assign(new Error('d'), { message: 12 })), circle,
  buffer: shared, views: [new Uint8Array(shared, 4, 4), new Uint16Array(shared, 2), new DataView(shared, 1, 3), shared], floats: new Float64Array([1.5, NaN]), bigs: new BigInt64Array([-1n]), view: new DataView(new ArrayBuffer(3)), nothing: new Uint8Array(0),
  bigints: [1n << 63n, 1n << 64n, -(1n << 64n), (1n << 200n) - 1n, -1n, 0n, 3n ** 300n],
  twice: (() => { const r = /x/, s = new String('s'), e = at(new Error('e')), b = Buffer.from([1]); return [r, r, s, s, e, e, { b }, [b]]; })(),
};
for (const [k, v] of Object.entries(values)) {
  const list = [structuredClone(v), sent(v), v8.deserialize(v8.serialize(v))];
  const texts = list.map((c) => attempt(() => `${show(c)} ${Object.prototype.toString.call(c)} ${c.constructor?.name} ${typeof c.length === 'number' && c.length > 9 ? c.length : flags(c)}`));
  console.log(k, texts[0], texts[1] === texts[0] ? '' : texts[1], texts[2] === texts[0] ? '' : texts[2]);
  const bytes = v8.serialize(v);
  console.log('  ', bytes.length > 300 ? bytes.length : bytes.toString('hex'), v8.serialize(list[0]).equals(bytes) || k === 'twice' || Array.isArray(v));
}

// what belongs together stays together
const t = structuredClone(values.twice);
console.log(t[0] === t[1], t[2] === t[3], t[4] === t[5], t[6].b === t[7][0], t[6].b.constructor.name);
const w = structuredClone(values.views);
console.log(w[0].buffer === w[1].buffer, w[2].buffer === w[3], w[3] !== shared, (new Uint8Array(w[3])[4] = 9, w[0][0]), new Uint8Array(shared)[4]);
const c = structuredClone(circle);
console.log(c.cause.again === c, c.stack, (c.stack = 'other', c.stack), flags(c));
const pooled = Buffer.from('abc'), copy = structuredClone(pooled);
console.log(copy.byteOffset === pooled.byteOffset, copy.buffer.byteLength === pooled.buffer.byteLength, Buffer.from(copy).toString());

// a copy of a regular expression begins at the start, and what it finds shows
/(b)/.exec('b');
const r = structuredClone(/(a)/g); r.exec('a');
console.log(RegExp.$1, r.lastIndex, (sent(/(c)/).exec('c'), RegExp.$1));

// what a program has a say in
const seen = [];
const e1 = at(new Error('1')); Object.defineProperty(e1, 'message', { get() { seen.push('message'); return 'got'; } });
const e2 = at(new Error('2')); Object.defineProperty(e2, 'name', { get() { seen.push('name'); return 'TypeError'; } });
const e3 = at(new Error('3')); Object.defineProperty(e3, 'cause', { get() { seen.push('cause'); return 'why'; }, enumerable: false });
const e4 = new Error('4'); Object.defineProperty(e4, 'stack', { get() { seen.push('stack'); return 'mine'; } });
const e5 = at(new Error('5')); e5.name = { toString() { seen.push('text'); return 'RangeError'; } };
for (const e of [e1, e2, e3, e4, e5]) { const x = structuredClone(e); console.log(x.constructor.name, x.message, x.stack, x.cause, seen.splice(0).join()); }
for (const how of [(e) => delete e.cause, (e) => { e.cause = 2; }]) { const e = new Error('q', { cause: 1 }); Object.defineProperty(e, 'stack', { get() { how(e); return 'S'; } }); console.log(v8.serialize(e).toString('hex')); }
const e6 = new Error('6'), e7 = new Error('7'), e8 = new Error('8');
Error.prepareStackTrace = (e, sites) => { seen.push(e.message, Array.isArray(sites)); if (e === e7) throw new Error('no'); return e === e8 ? 8 : 'prepared'; };
console.log(structuredClone([e6, e6])[1].stack, e6.stack, attempt(() => structuredClone(e7)), structuredClone(e8).stack, seen.join());
Error.prepareStackTrace = undefined;
const own = structuredClone(new TypeError('with frames'));
console.log(own.stack.split('\n')[0], own.stack.includes('clone_kinds.js'), own instanceof TypeError, own.toString());

// what cannot be copied is told as before
const gone = new Uint8Array(4); gone.buffer.transfer();
console.log(attempt(() => structuredClone(gone)), '|', attempt(() => structuredClone([Object(Symbol('s'))])), '|', attempt(() => structuredClone([/a/, () => 1])));
const long = new ArrayBuffer(4, { maxByteLength: 8 }), track = new Uint8Array(long), lc = structuredClone([track, long]);
lc[1].resize(8); console.log(lc[0].length, lc[1].maxByteLength, structuredClone(new Uint8Array(new SharedArrayBuffer(2))).buffer.constructor.name);
for (const bytes of ['ff0f5201612201', 'ff0f522201285f00', 'ff0f5222016103', 'ff0f52220161c000', 'ff0f5a11', 'ff0f5a01', 'ff0f5a06010203', 'ff0f72724d2e', 'ff0f726d2201612e', 'ff0f72732201612e', 'ff0f722e', 'ff0f7363040061006200', 'ff0f6103490249024002' + '03', 'ff0f6103490249024001' + '03', 'ff0f6103490a490240010' + '3', 'ff0f61ffffffff0f4000ffffffff0f', 'ff0f41032d49022d240003']) {
  console.log(bytes, attempt(() => show(v8.deserialize(Buffer.from(bytes, 'hex')))));
}
// next to something that only the library can write
for (const x of [/a.b/s, /x/dimuy, at(new TypeError('t', { cause: /s/gs })), [1, , Object('s')], 1n << 99n]) {
  const { port1: a, port2: b } = new MessageChannel(), { v } = structuredClone({ v: x, a }, { transfer: [a] });
  console.log(show(v), flags(Object(v)), v instanceof RegExp && (v.exec('a\nb'), RegExp.lastMatch)); b.close();
}
port1.close();
