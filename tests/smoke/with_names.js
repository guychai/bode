// Names inside of `with`, as templates use them: found in the object, above it, outside of it, and all that can change on the way.
const out = [];
const show = (name, v) => out.push(`${name}: ${v}`);
const template = new Function('locals', 'esc', 'n', `
  let out = '';
  const add = (s) => { if (s !== undefined && s !== null) out += s; };
  with (locals || {}) {
    add('<h1>'); add(esc(title)); add('</h1>');
    for (let i = 0; i < n; i++) { add(items[i].name); add(price(items[i])); if (typeof missing !== 'undefined') add(missing); }
    items.forEach(function (it) { add(it.id); add(esc(title)); add(suffix); });
  }
  return out;`);
const suffixes = ['!', '?', undefined];
let sum = 0;
for (let i = 0; i < 3000; i++) {
  const base = { suffix: suffixes[i % 3], price(it) { return `${this === l}${it.id}`; } };
  const l = Object.assign(Object.create(i % 5 ? base : { __proto__: base, extra: 1 }), { title: `t${i % 7}`, items: [{ id: 1, name: 'a' }, { id: 2, name: 'b' }] });
  if (i % 4 === 0) l.missing = 'm';
  if (i % 9 === 0) l.price = function (it) { return typeof this + it.id; };
  const s = template(l, (x) => x + '~', 2);
  for (let j = 0; j < s.length; j++) sum = (sum * 31 + s.charCodeAt(j)) | 0;
}
show('templates', sum);

// changes while it is hot
const read = new Function('o', 'x', 'with (o) { return x; }');
const call = new Function('o', 'f', 'with (o) { return f(); }');
const write = new Function('o', 'x', 'v', 'with (o) { x = v; } return x;');
const both = new Function('o', 'p', 'x', 'with (o) { with (p) { return x; } }');
const type = new Function('o', 'with (o) { return typeof nowhere; }');
const len = new Function('o', 'length', 'with (o) { return length; }');
const plain = { x: 1 };
let a = 0;
for (let i = 0; i < 4000; i++) a += read(plain, 10) + read({ y: 1 }, 10);
show('read', a);
Object.prototype.x = 5; show('above', read({ y: 1 }, 10)); delete Object.prototype.x; show('gone', read({ y: 1 }, 10));
let gets = 0;
Object.defineProperty(plain, 'x', { get() { gets++; return this === plain ? 'got' : 'other'; }, configurable: true });
show('getter', [read(plain, 1), read(plain, 1), gets]);
Object.defineProperty(plain, 'x', { value: undefined, configurable: true }); show('undefined', read(plain, 1));
delete plain.x; show('deleted', read(plain, 1));
const hidden = { x: 3, [Symbol.unscopables]: { x: true } };
for (let i = 0; i < 300; i++) a += read(hidden, 10) + read({ x: 1 }, 10);
show('unscopables', [a, read(hidden, 1)]);
hidden[Symbol.unscopables].x = false; show('seen again', read(hidden, 1));
Object.prototype[Symbol.unscopables] = { x: 1 }; show('for all', read({ x: 3 }, 1)); delete Object.prototype[Symbol.unscopables]; show('for none', read({ x: 3 }, 1));
show('array', [read(Object.assign([1], { x: 4 }), 1), new Function('o', 'keys', 'with (o) return keys')([1], 'outside'), new Function('o', 'join', 'with (o) return join("-")')([1, 2], 'outside')]);
const log = [];
const proxy = new Proxy({ x: 8 }, { has(t, k) { log.push(`has ${String(k)}`); return k in t; }, get(t, k) { log.push(`get ${String(k)}`); return t[k]; } });
show('proxy', [read(proxy, 1), [...new Set(log)]]);
const blind = new Proxy({ x: 8 }, { has() { return false; } });
for (let i = 0; i < 300; i++) a += read(blind, 1) + read({ x: 2 }, 1);
show('blind proxy', [a, read(blind, 1)]);
show('over a proxy', read(Object.create(blind), 1));
let b = 0;
for (let i = 0; i < 2000; i++) { b += call({ f() { return this.k; }, k: 2 }, () => 1) + call({ k: 3 }, function () { return this === undefined || this === globalThis ? 1 : 100; }); }
show('call', b);
for (let i = 0; i < 2000; i++) { const o = { x: 1 }; b += write(o, 5, i) + o.x + write({ y: 1 }, 5, i); }
show('write', b);
for (let i = 0; i < 2000; i++) b += both({ x: 1 }, { y: 1 }, 7) + both({ x: 1 }, { x: 2 }, 7) + both({ y: 1 }, { y: 1 }, 7);
show('two', b);
const types = new Set(); for (let i = 0; i < 2000; i++) types.add(type(i % 2 ? { nowhere: i } : {})); show('typeof', [...types]);
for (let i = 0; i < 2000; i++) b += len([1, 2, 3], 9) + len('four', 9) + len(new Uint8Array(5), 9) + len({}, 9) + len(new String('six'), 9);
show('length', b);
show('values', [read(7, 'outside'), read('text', 'outside'), read(Object.create(null), 'outside')]);
for (const v of [null, undefined]) { try { read(v, 1); } catch (e) { show('none', e.constructor.name); } }
// the name appears, and goes, between the look and the read
const strict = new Function('o', 'with (o) { return (function () { "use strict"; return x; }); }');
const fickle = { get x() { delete this.x; return 2; } }; const f = strict(fickle); show('fickle', f()); try { f(); } catch (e) { show('fickle', e.message); }
// variables of eval, and a closure that outlives the scope
const withEval = new Function('s', 'o', 'eval(s); with (o) { return [typeof made, z, () => z]; }');
for (let i = 0; i < 500; i++) { const o = { z: i }; const r = withEval(i % 2 ? 'var made = 1' : '0', o); o.z++; b += r[1] + r[2]() + r[0].length; }
show('eval', b);
// a generator, and an exception that leaves the scope
const gen = new Function('o', 'x', 'return (function* () { with (o) { yield x; o.x = 9; yield x; } yield x; })()');
for (let i = 0; i < 500; i++) b += [...gen({ x: 1 }, 4)].join('').length; show('generator', [...gen({ x: 1 }, 4)]);
const thrower = new Function('o', 'x', 'try { with (o) { x(); } } catch (e) { return x + e.message; }');
let c = ''; for (let i = 0; i < 500; i++) c = thrower({ x() { throw new Error('out'); } }, 6); show('thrown', c);
const loops = new Function('o', 'n', 'let s = 0; for (let i = 0; i < n; i++) with (o) { s += v; if (i % 3 === 0) continue; s += w; } return s;');
show('loops', loops({ v: 1, w: 2 }, 5000));
console.log(out.join('\n'));
