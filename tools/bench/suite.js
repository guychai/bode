// Micro benchmarks for the engine and the hot library paths. `node tools/bench/run.mjs` runs them;
// any single one runs with `./bode tools/bench/suite.js <name prefix>`. Prints one JSON object of
// nanoseconds of CPU time per operation.
'use strict';

const benches = [];
/** `fn(n)` does the operation n times and returns something that depends on the work. */
const bench = (name, fn) => benches.push({ name, fn });

// ---- calls
function empty() {}
function add3(a, b, c) { return a + b + c; }
bench('loop/empty', (n) => { let i = 0; for (; i < n; i++); return i; });
bench('loop/arith', (n) => { let x = 1; for (let i = 0; i < n; i++) x = (x * 31 + i) & 0xffff; return x; });
bench('call/empty', (n) => { for (let i = 0; i < n; i++) empty(); });
bench('call/args', (n) => { let s = 0; for (let i = 0; i < n; i++) s = add3(s, i, 1); return s; });
bench('call/recursive', (n) => {
  const fib = (k) => (k < 2 ? 1 : fib(k - 1) + fib(k - 2));
  let s = 0;
  for (let i = 0; i < n; i += 177) s += fib(10); // 177 calls each
  return s;
});
bench('call/closure', (n) => {
  let count = 0;
  const inc = () => { count++; };
  for (let i = 0; i < n; i++) inc();
  return count;
});
bench('call/native', (n) => { let s = 0; for (let i = 0; i < n; i++) s += Math.abs(-i); return s; });
bench('call/apply', (n) => { let s = 0; for (let i = 0; i < n; i++) s = Reflect.apply(add3, null, [s, i, 1]); return s; });
bench('call/rest-spread', (n) => {
  const f = (...a) => a.length;
  const args = [1, 2, 3];
  let s = 0;
  for (let i = 0; i < n; i++) s += f(...args);
  return s;
});
bench('closure/create', (n) => { let f; for (let i = 0; i < n; i++) f = () => i; return f(); });

// ---- objects
const point = { x: 1, y: 2, z: 3, w: 4 };
class Base { constructor(a) { this.a = a; } value() { return this.a; } get twice() { return this.a * 2; } }
class Derived extends Base { constructor(a) { super(a); this.b = 1; } sum() { return this.value() + this.b; } }
class Secret { #n = 0; bump() { return ++this.#n; } }
bench('prop/get', (n) => { let s = 0; for (let i = 0; i < n; i += 4) s += point.x + point.y + point.z + point.w; return s; });
bench('prop/set', (n) => { const o = { x: 0, y: 0 }; for (let i = 0; i < n; i += 2) { o.x = i; o.y = i; } return o.x; });
bench('prop/many', (n) => {
  const o = {};
  for (let i = 0; i < 40; i++) o['key' + i] = i;
  let s = 0;
  for (let i = 0; i < n; i += 2) s += o.key3 + o.key37;
  return s;
});
bench('prop/computed', (n) => {
  const keys = ['x', 'y', 'z', 'w'];
  let s = 0;
  for (let i = 0; i < n; i++) s += point[keys[i & 3]];
  return s;
});
bench('method/prototype', (n) => { const o = new Derived(1); let s = 0; for (let i = 0; i < n; i++) s += o.value(); return s; });
bench('method/getter', (n) => { const o = new Derived(1); let s = 0; for (let i = 0; i < n; i++) s += o.twice; return s; });
bench('private/field', (n) => { const o = new Secret(); let s = 0; for (let i = 0; i < n; i++) s = o.bump(); return s; });
bench('object/literal', (n) => { let o; for (let i = 0; i < n; i++) o = { a: i, b: 2, c: 'x' }; return o; });
bench('object/new', (n) => { let o; for (let i = 0; i < n; i++) o = new Base(i); return o; });
bench('object/new-derived', (n) => { let o; for (let i = 0; i < n; i++) o = new Derived(i); return o; });
// classes that a factory or a function makes each time it runs, with some objects of each
const anew = (n, size, make) => { let odd = 0; for (let i = 0; i < n; i += size) { const C = make(); for (let j = 0; j < size; j++) if (!(new C(j, 1) instanceof C)) odd++; } return odd; };
bench('class/anew', (n) => anew(n, 500, () => class { constructor(k, d) { this.k = k; this.d = d; } }));
bench('class/anew-derived', (n) => anew(n, 500, () => { class M { constructor(k, d) { this.k = k; this.d = d; } } class N extends M { get twice() { return this.k * 2; } } return class extends N {}; }));
bench('object/spread', (n) => { let o; for (let i = 0; i < n; i++) o = { ...point, x: i }; return o; });
bench('object/destructure', (n) => { let s = 0; for (let i = 0; i < n; i++) { const { x, w } = point; s += x + w; } return s; });
bench('object/keys', (n) => { let s = 0; for (let i = 0; i < n; i++) s += Object.keys(point).length; return s; });
bench('object/for-in', (n) => { let s = 0; for (let i = 0; i < n; i += 4) for (const k in point) s += k.length; return s; });

// ---- arrays
const nums = Array.from({ length: 1000 }, (_, i) => i);
bench('array/index', (n) => { let s = 0; for (let i = 0; i < n; i++) s += nums[i % 1000]; return s; });
bench('array/set', (n) => { const a = nums.slice(); for (let i = 0; i < n; i++) a[i % 1000] = i; return a; });
bench('array/push-pop', (n) => { const a = []; for (let i = 0; i < n; i += 2) a.push(i); while (a.length) a.pop(); return a; });
bench('array/queue', (n) => { const a = nums.slice(0, 100); for (let i = 0; i < n; i++) { a.push(i); a.shift(); } return a; });
bench('array/for-of', (n) => { let s = 0; for (let i = 0; i < n; i += 1000) for (const v of nums) s += v; return s; });
bench('array/forEach', (n) => { let s = 0; for (let i = 0; i < n; i += 1000) nums.forEach((v) => { s += v; }); return s; });
bench('array/map-filter', (n) => { let a; for (let i = 0; i < n; i += 2000) a = nums.map((v) => v + 1).filter((v) => v & 1); return a; });
bench('array/sort', (n) => {
  const src = nums.map((v) => (v * 7919) % 1009);
  let a;
  for (let i = 0; i < n; i += 1000) a = src.slice().sort((x, y) => x - y);
  return a;
});
bench('array/destructure', (n) => { let s = 0; const p = [1, 2]; for (let i = 0; i < n; i++) { const [a, b] = p; s += a + b; } return s; });

// ---- strings
const text = 'The quick brown fox jumps over the lazy dog. '.repeat(20);
bench('string/concat', (n) => { let s = ''; for (let i = 0; i < n; i++) { s += 'ab'; if (s.length > 20000) s = ''; } return s; });
bench('string/template', (n) => { let s; for (let i = 0; i < n; i++) s = `a${i}b`; return s; });
// what template engines make of a page, one entry after the other: the text so far belongs to the function itself, or to one outside, as in Pug and EJS
const entries = Array.from({ length: 200 }, (_, i) => ({ name: `entry ${i}`, kind: i & 1 ? 'open' : 'done' }));
const pageOwn = (count) => { let html = ''; for (let i = 0; i < count; i++) { const e = entries[i]; html = html + '<li class="' + e.kind + '">' + e.name + '</li>'; } return html; };
const pageShared = (count) => {
  let html = '';
  (function () { for (let i = 0; i < count; i++) { const e = entries[i]; html = html + '<li class="' + e.kind + '">' + e.name + '</li>'; } })();
  return html;
};
for (const [name, page] of [['own', pageOwn], ['shared', pageShared]]) for (const [size, count] of [['short', 8], ['long', 200]]) {
  bench(`string/page, ${name}, ${size}`, (n) => { let c = 0; for (let i = 0; i < n; i += count) c += page(count).charCodeAt(9); return c; });
}
bench('string/slice', (n) => { let s; for (let i = 0; i < n; i++) s = text.slice(i % 800, i % 800 + 12); return s; });
bench('string/compare', (n) => {
  const a = 'some-event-name' + n, b = 'some-event-name' + n;
  let c = 0;
  for (let i = 0; i < n; i++) if (a === b) c++;
  return c;
});
bench('string/charCodeAt', (n) => { let s = 0; for (let i = 0; i < n; i++) s += text.charCodeAt(i % 800); return s; });
bench('string/index', (n) => { let s = 0; for (let i = 0; i < n; i++) if (text[i % 800] === 'o') s++; return s; });
bench('string/split-join', (n) => { let s; for (let i = 0; i < n; i += 180) s = text.split(' ').join('-'); return s; });
bench('string/regexp', (n) => { let c = 0; for (let i = 0; i < n; i++) if (/^(\w+)-(\d+)$/.test('event-' + (i & 1023))) c++; return c; });
bench('string/replace', (n) => { let s; for (let i = 0; i < n; i += 20) s = text.replace(/fox/g, 'cat'); return s; });

// ---- regular expressions
const words = ('The quick brown fox jumps over the lazy dog; it costs $12.50 on 2024-05-17, says mail@example.org & more. '.repeat(3) + '\n').repeat(4);
const source = `export function find(list, key = 'id') {\n  // looks for it\n  const found = list.filter((one) => one[key] !== null && one.count >= 0x1f);\n  if (!found.length) return undefined;\n  return { ...found[0], $name: "a \\"text\\"", at: 12.5e3 }; /* done */\n}\n`.repeat(4);
const long = 'abcdefghij klmnopqrst uvwxyz '.repeat(3000);
bench('regexp/test, hit', (n) => { let c = 0; const re = /\d+/; for (let i = 0; i < n; i++) if (re.test('ab 12')) c++; return c; });
bench('regexp/test, miss', (n) => { let c = 0; const re = /^\s*$/; for (let i = 0; i < n; i++) if (re.test('ab 12')) c++; return c; });
bench('regexp/exec', (n) => { let c = 0; const re = /^(\w+)=(.*)$/; for (let i = 0; i < n; i++) c += re.exec('name=value')[1].length; return c; });
bench('regexp/exec, names', (n) => { let c = 0; const re = /(?<year>\d{4})-(?<month>\d\d)/; for (let i = 0; i < n; i++) c += re.exec('on 2024-05-17').groups.month.length; return c; });
bench('regexp/exec, global', (n) => { let c = 0; const re = /\w+/g; while (c < n) { let m; while ((m = re.exec(words)) !== null) c += m[0].length > 0 ? 1 : 0; } return c; });
bench('regexp/match', (n) => { let c = 0; for (let i = 0; i < n; i++) c += 'key: value'.match(/^([^:]+):\s*(.*)$/)[2].length; return c; });
bench('regexp/match, global', (n) => { let c = 0; while (c < n) c += words.match(/\w+/g).length; return c; });
bench('regexp/matchAll', (n) => { let c = 0; while (c < n) for (const m of words.matchAll(/[a-z]+/g)) c += m.index >= 0 ? 1 : 0; return c; });
bench('regexp/search', (n) => { let c = 0; for (let i = 0; i < n; i++) c += 'some text, then'.search(/[,;]/); return c; });
bench('regexp/replace, one', (n) => { let s; for (let i = 0; i < n; i++) s = 'a/b/c.js'.replace(/\.js$/, '.ts'); return s; });
bench('regexp/replace, none', (n) => { let s; for (let i = 0; i < n; i++) s = 'plain text'.replace(/[&<>"']/g, '_'); return s; });
bench('regexp/replace, groups', (n) => { let s; for (let i = 0; i < n; i++) s = 'some-dashed-name'.replace(/-(\w)/g, '_$1'); return s; });
bench('regexp/replace, function', (n) => { let s; for (let i = 0; i < n; i++) s = 'some-dashed-name'.replace(/-(\w)/g, (_, c) => c.toUpperCase()); return s; });
bench('regexp/replace, escape', (n) => { let s; const to = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }; for (let i = 0; i < n; i += 100) s = words.replace(/[&<>]/g, (c) => to[c]); return s; });
bench('regexp/split', (n) => { let c = 0; for (let i = 0; i < n; i += 4) c += 'one, two,three ,four'.split(/\s*,\s*/).length; return c; });
bench('regexp/tokens, sticky', (n) => {
  const rules = [/[ \t\n]+/y, /\/\/.*|\/\*[^]*?\*\//y, /[A-Za-z_$][\w$]*/y, /0x[\da-f]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?/y, /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/y, /\.\.\.|=>|[!=]==?|[<>]=?|&&|\|\||[-+*/%!?:;,.(){}[\]=]/y];
  let c = 0;
  while (c < n) for (let at = 0; at < source.length; c++) { let hit = 0; for (const re of rules) { re.lastIndex = at; if (re.test(source)) { hit = re.lastIndex; break; } } at = hit || at + 1; }
  return c;
});
bench('regexp/tokens, one pattern', (n) => {
  const re = /(\s+)|(\/\/.*|\/\*[^]*?\*\/)|([A-Za-z_$][\w$]*)|(\d[\w.]*)|('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")|([^\s\w$]+?)/g;
  let c = 0;
  while (c < n) { re.lastIndex = 0; for (let m; (m = re.exec(source)); c++) if (m[3] === '') return; }
  return c;
});
bench('regexp/keywords', (n) => { let c = 0; while (c < n) c += source.match(/\b(?:const|let|var|function|return|if|else|for|while|export|import|null|undefined)\b/g).length * 10; return c; });
bench('regexp/ignore case', (n) => { let c = 0; for (let i = 0; i < n; i++) if (/^content-(?:type|length)$/i.test('Content-Length')) c++; return c; });
bench('regexp/unicode', (n) => { let c = 0; for (let i = 0; i < n; i++) if (/^\p{L}[\p{L}\p{N}_]*$/u.test('größe_12')) c++; return c; });
bench('regexp/lookahead', (n) => { let s; for (let i = 0; i < n; i++) s = '1234567'.replace(/\B(?=(\d{3})+(?!\d))/g, ','); return s; });
bench('regexp/lazy', (n) => { let c = 0; for (let i = 0; i < n; i++) c += /<b>(.*?)<\/b>/.exec('it is <b>very bold</b> here')[1].length; return c; });
bench('regexp/long text, literal', (n) => { let c = 0; for (let i = 0; i < n; i += long.length) if (/nowhere/.test(long)) c++; return c; });
bench('regexp/long text, class', (n) => { let c = 0; for (let i = 0; i < n; i += long.length) if (/[0-9]+/.test(long)) c++; return c; });
bench('regexp/long text, words', (n) => { let c = 0; for (let i = 0; i < n; i += long.length) if (/(?:error|warning|fatal):/.test(long)) c++; return c; });
bench('regexp/long text, end', (n) => { let c = 0; for (let i = 0; i < n; i += long.length) if (/\s+$/.test(long)) c++; return c; });
bench('regexp/new', (n) => { let c = 0; for (let i = 0; i < n; i++) if (new RegExp('^a' + (i & 7)).test('a5')) c++; return c; });

// ---- collections, buffers
bench('map/get-set', (n) => { const m = new Map(); for (let i = 0; i < n; i += 2) { m.set(i & 1023, i); m.get(i & 511); } return m; });
bench('map/string-keys', (n) => {
  const keys = nums.slice(0, 64).map((v) => 'key-' + v);
  const m = new Map(keys.map((k) => [k, 1]));
  let s = 0;
  for (let i = 0; i < n; i++) s += m.get(keys[i & 63]);
  return s;
});
bench('set/iterate', (n) => { const m = new Set(nums); let s = 0; for (let i = 0; i < n; i += 1000) for (const v of m) s += v; return s; });
bench('typed/get-set', (n) => { const a = new Uint8Array(1024); for (let i = 0; i < n; i += 2) a[i & 1023] = a[(i + 7) & 1023] + 1; return a; });
bench('buffer/from-string', (n) => { let b; for (let i = 0; i < n; i++) b = Buffer.from('hello'); return b; });
bench('buffer/toString', (n) => { const b = Buffer.from('hello world'); let s; for (let i = 0; i < n; i++) s = b.toString(); return s; });
bench('buffer/alloc', (n) => { let b; for (let i = 0; i < n; i++) b = Buffer.alloc(64); return b; });
bench('buffer/allocUnsafe', (n) => { let b; for (let i = 0; i < n; i++) b = Buffer.allocUnsafe(64); return b; });
bench('buffer/from-array', (n) => { let b; for (let i = 0; i < n; i++) b = Buffer.from([1, 2, 3, i & 255]); return b; });
bench('buffer/from-hex', (n) => { let b; for (let i = 0; i < n; i++) b = Buffer.from('0123456789abcdef', 'hex'); return b; });
bench('buffer/to-hex', (n) => { const b = Buffer.from('hello world'); let s; for (let i = 0; i < n; i++) s = b.toString('hex'); return s; });
bench('buffer/to-base64', (n) => { const b = Buffer.from('hello world'); let s; for (let i = 0; i < n; i++) s = b.toString('base64'); return s; });
bench('buffer/latin1', (n) => { const b = Buffer.from('hello world'); let s; for (let i = 0; i < n; i++) s = b.toString('latin1', 0, 5); return s; });
bench('buffer/subarray', (n) => { const b = Buffer.alloc(64); let s; for (let i = 0; i < n; i++) s = b.subarray(i & 31, 40); return s; });
bench('buffer/slices', (n) => { const b = Buffer.alloc(64); let c = 0; for (let i = 0; i < n; i++) c += b.subarray(i & 31, 40).length; return c; });
bench('buffer/concat', (n) => { const l = [Buffer.from('hello '), Buffer.from('world')]; let b; for (let i = 0; i < n; i++) b = Buffer.concat(l); return b; });
bench('buffer/equals', (n) => { const a = Buffer.from('hello world'), b = Buffer.from('hello world'); let c = 0; for (let i = 0; i < n; i++) if (a.equals(b)) c++; return c; });
bench('buffer/write', (n) => { const b = Buffer.alloc(64); let c = 0; for (let i = 0; i < n; i++) c += b.write('hello', i & 31); return c; });
bench('buffer/byteLength', (n) => { let c = 0; for (let i = 0; i < n; i++) c += Buffer.byteLength('hello world'); return c; });
bench('buffer/writeUInt32', (n) => { const b = Buffer.alloc(64); for (let i = 0; i < n; i++) b.writeUInt32LE(i, i & 31); return b; });
bench('buffer/readUInt16', (n) => { const b = Buffer.alloc(64); let s = 0; for (let i = 0; i < n; i++) s += b.readUInt16LE(i & 31); return s; });
bench('typed/new', (n) => { let b; for (let i = 0; i < n; i++) b = new Uint8Array(16); return b; });
bench('typed/new-float', (n) => { let b; for (let i = 0; i < n; i++) b = new Float64Array(4); return b; });
bench('typed/of-list', (n) => { let b; for (let i = 0; i < n; i++) b = new Uint8Array([1, 2, 3, 4]); return b; });
bench('typed/subarray', (n) => { const a = new Uint8Array(64); let b; for (let i = 0; i < n; i++) b = a.subarray(i & 31, 40); return b; });
bench('typed/set', (n) => { const a = new Uint8Array(64), b = new Uint8Array(16); for (let i = 0; i < n; i++) a.set(b, i & 31); return a; });
bench('text/encode', (n) => { const e = new TextEncoder(); let b; for (let i = 0; i < n; i++) b = e.encode('hello world'); return b; });
bench('text/encodeInto', (n) => { const e = new TextEncoder(), b = new Uint8Array(64); let c = 0; for (let i = 0; i < n; i++) c += e.encodeInto('hello world', b).written; return c; });
bench('text/decode', (n) => { const d = new TextDecoder(), b = new TextEncoder().encode('hello world'); let s; for (let i = 0; i < n; i++) s = d.decode(b); return s; });
bench('buffer/readUInt32', (n) => { const b = Buffer.alloc(64); let s = 0; for (let i = 0; i < n; i++) s += b.readUInt32BE(i & 31); return s; });

// ---- control flow
bench('exception/throw', (n) => { let c = 0; for (let i = 0; i < n; i++) try { throw i; } catch { c++; } return c; });
bench('exception/error', (n) => { let c = 0; for (let i = 0; i < n; i++) try { throw new Error('x'); } catch { c++; } return c; });
bench('exception/try', (n) => { let c = 0; for (let i = 0; i < n; i++) try { c++; } finally { c--; } return c; });
bench('generator/next', (n) => {
  function* count(k) { for (let i = 0; i < k; i++) yield i; }
  let s = 0;
  for (const v of count(n)) s += v;
  return s;
});
bench('async/await', async (n) => { let s = 0; for (let i = 0; i < n; i++) s += await i; return s; });
bench('async/function', async (n) => { const f = async (x) => x; let s = 0; for (let i = 0; i < n; i++) s += await f(i); return s; });
bench('promise/then', async (n) => { let p = Promise.resolve(0); for (let i = 0; i < n; i++) p = p.then((v) => v + 1); return p; });

// ---- Math
for (const [name, step] of [['sin', 0.1], ['cos', 0.1], ['tan', 0.1], ['asin', 1e-9], ['acos', 1e-9], ['atan', 0.01], ['sinh', 1e-6], ['cosh', 1e-6], ['tanh', 1e-6], ['asinh', 0.1], ['acosh', 1.1],
  ['atanh', 1e-9], ['exp', 1e-6], ['expm1', 1e-6], ['log', 0.1], ['log2', 0.1], ['log10', 0.1], ['log1p', 0.1], ['cbrt', 0.1]])
  bench(`math/${name}`, new Function('n', `let s = 0; for (let i = 1; i <= n; i++) s += Math.${name}(i * ${step}); return s;`));
bench('math/sin, large', (n) => { let s = 0; for (let i = 1; i <= n; i++) s += Math.sin(i * 1e12); return s; });
bench('math/atan2', (n) => { let s = 0; for (let i = 1; i <= n; i++) s += Math.atan2(i, 1000.5); return s; });
bench('math/hypot', (n) => { let s = 0; for (let i = 1; i <= n; i++) s += Math.hypot(i, 1000.5); return s; });
bench('math/pow', (n) => { let s = 0; for (let i = 1; i <= n; i++) s += (i * 0.1) ** 1.3; return s; });
bench('math/square', (n) => { let s = 0; for (let i = 1; i <= n; i++) s += (i * 0.1) ** 2; return s; });

// ---- memory
bench('gc/tree', (n) => {
  const make = (d) => (d === 0 ? { l: null, r: null } : { l: make(d - 1), r: make(d - 1) });
  let t;
  for (let i = 0; i < n; i += 2047) t = make(10);
  return t;
});
bench('gc/strings', (n) => { const keep = []; for (let i = 0; i < n; i++) keep[i & 1023] = 'item number ' + i; return keep; });

// ---- library
const EventEmitter = require('events');
const { Readable, Writable, Transform } = require('stream');
bench('events/emit', (n) => {
  const e = new EventEmitter();
  let c = 0;
  e.on('x', (v) => { c += v; });
  for (let i = 0; i < n; i++) e.emit('x', 1);
  return c;
});
bench('events/on-off', (n) => {
  const e = new EventEmitter();
  const f = () => {};
  for (let i = 0; i < n; i++) { e.on('x', f); e.removeListener('x', f); }
  return e;
});
bench('process/nextTick', (n) => new Promise((resolve) => {
  let left = n;
  const f = () => { if (--left <= 0) resolve(left); };
  for (let i = 0; i < n; i++) process.nextTick(f);
}));
bench('timers/setImmediate', (n) => new Promise((resolve) => {
  let left = n;
  const f = () => { if (--left <= 0) resolve(left); else setImmediate(f); };
  setImmediate(f);
}));
const chunk = Buffer.from('some data');
bench('stream/readable-push', (n) => new Promise((resolve) => {
  let i = 0;
  const r = new Readable({ read() { this.push(i++ < n ? chunk : null); } });
  r.on('data', () => {}).on('end', resolve);
}));
bench('stream/writable-write', (n) => new Promise((resolve) => {
  const w = new Writable({ write(c, e, cb) { cb(); } });
  for (let i = 0; i < n; i++) w.write(chunk);
  w.end(resolve);
}));
bench('stream/transform-write', (n) => new Promise((resolve) => {
  const t = new Transform({ transform(c, e, cb) { cb(null, c); } });
  t.on('data', () => {}).on('end', resolve);
  for (let i = 0; i < n; i++) t.write(chunk);
  t.end();
}));
bench('json/round-trip', (n) => {
  const doc = { name: 'x', list: [1, 2, 3], nested: { a: true, b: null, c: 'text' } };
  let o;
  for (let i = 0; i < n; i++) o = JSON.parse(JSON.stringify(doc));
  return o;
});

// ---- what programs call of the library, in small pieces
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const url = require('node:url');
const util = require('node:util');
const crypto = require('node:crypto');
const assert = require('node:assert');
const querystring = require('node:querystring');
const { StringDecoder } = require('node:string_decoder');
const { AsyncLocalStorage } = require('node:async_hooks');
const { performance } = require('node:perf_hooks');
/** A bench that does one thing over and over. `f` gets the round and returns something, the last of which is kept. */
const each = (name, f) => bench(name, (n) => { let x; for (let i = 0; i < n; i++) x = f(i); return x; });

const links = ['https://example.com/a/b?x=1&y=2#z', 'http://user:pw@localhost:8080/', 'https://sub.example.org/very/long/path/to/a/file.html', 'file:///home/user/project/index.js'];
each('url/new', (i) => new URL(links[i & 3]));
each('url/new, parts', (i) => { const u = new URL(links[i & 3]); return u.hostname.length + u.pathname.length + u.search.length; });
each('url/new, relative', (i) => new URL('../c/d.js?q=1', links[(i & 1) * 2]).href);
each('url/canParse', (i) => URL.canParse(links[i & 3]));
each('url/set', (i) => { const u = new URL(links[0]); u.pathname = '/x' + (i & 7); u.search = '?a=b'; return u.href; });
each('url/searchParams.get', () => new URL(links[0]).searchParams.get('y'));
each('url/fileURLToPath', () => url.fileURLToPath(links[3]));
each('url/pathToFileURL', () => url.pathToFileURL('/home/user/project/index.js').href);
each('url/parse, old', (i) => url.parse(links[i & 3]).pathname);
each('params/new', () => new URLSearchParams('a=1&b=2&c=hello+world&d=%C3%A4'));
each('params/of an object', () => new URLSearchParams({ a: '1', b: '2', c: 'hello world' }).toString());
each('querystring/parse', () => querystring.parse('a=1&b=2&c=hello+world&d=%C3%A4&a=3'));
each('querystring/stringify', () => querystring.stringify({ a: 1, b: 'two', c: ['x', 'y'], d: 'hello world' }));
each('uri/encodeURIComponent', (i) => encodeURIComponent(i & 1 ? 'hello world & more' : 'plain-text_only'));
each('uri/decodeURIComponent', (i) => decodeURIComponent(i & 1 ? 'hello%20world%20%26%20more' : 'plain-text_only'));

const record = { id: 17, name: 'a name', tags: ['a', 'b', 'c'], nested: { x: 1, y: [1, 2, { z: null }] }, when: new Date(0), ok: true };
const plain = { id: 17, name: 'a name', tags: ['a', 'b', 'c'], nested: { x: 1, y: [1, 2, { z: null }] }, ok: true };
const numbers = Array.from({ length: 100 }, (_, i) => i);
const records = Array.from({ length: 20 }, (_, i) => ({ id: i, name: 'n' + i, on: i % 2 === 0 }));
each('clone/number', (i) => structuredClone(i));
each('clone/object', () => structuredClone(record));
each('clone/array', () => structuredClone(numbers));
each('clone/records', () => structuredClone(records));
each('clone/map', () => structuredClone(new Map([['a', 1], ['b', { c: 2 }]])));
each('json/stringify, indented', () => JSON.stringify(plain, null, 2));
each('json/stringify, records', () => JSON.stringify(records));
const recordsText = JSON.stringify(records);
each('json/parse, records', () => JSON.parse(recordsText));
each('json/parse, reviver', () => JSON.parse('{"a":1,"b":[1,2]}', (k, v) => v));

const bytesOf = (s) => new TextEncoder().encode(s);
const short = bytesOf('hello world, 20 byte'), wide = bytesOf('grüße aus köln, 日本語 und mehr'), lines = bytesOf('some ascii text. '.repeat(60));
const utf8 = new TextDecoder(), utf16 = new TextDecoder('utf-16le'), latin = new TextDecoder('latin1');
each('text/decode, 20 bytes', () => utf8.decode(short));
each('text/decode, not ascii', () => utf8.decode(wide));
each('text/decode, 1000 bytes', () => utf8.decode(lines));
each('text/decode, utf-16', () => utf16.decode(short));
each('text/decode, latin1', () => latin.decode(short));
each('text/new and decode', () => new TextDecoder().decode(short));
each('text/decode, stream', () => { const d = new TextDecoder(); return d.decode(wide.subarray(0, 3), { stream: true }) + d.decode(wide.subarray(3), { stream: true }) + d.decode(); });
each('text/StringDecoder', () => { const d = new StringDecoder('utf8'); return d.write(wide.subarray(0, 3)) + d.write(wide.subarray(3)) + d.end(); });
each('text/btoa', () => btoa('hello world, 20 byte'));
each('text/atob', () => atob('aGVsbG8gd29ybGQsIDIwIGJ5dGU='));

const page = Buffer.alloc(1024, 'abcdefg'), pageB = Buffer.from(page), scratch = Buffer.alloc(1024);
page[1000] = 10;
each('buffer/compare', () => Buffer.compare(page, pageB));
each('buffer/compare, short', (i) => page.compare(pageB, i & 7, (i & 7) + 8, i & 7, (i & 7) + 8));
each('buffer/indexOf byte', () => page.indexOf(10));
each('buffer/indexOf string', () => page.indexOf('\n'));
each('buffer/indexOf buffer', ((what) => () => page.indexOf(what))(Buffer.from('\nabc')));
each('buffer/includes', () => page.includes('gab'));
each('buffer/swap16', () => scratch.swap16());
each('buffer/swap32, 64 bytes', ((b) => () => b.swap32())(Buffer.alloc(64)));
each('buffer/readInt32LE', (i) => page.readInt32LE(i & 1019));
each('buffer/readUInt32BE', (i) => page.readUInt32BE(i & 1019));
each('buffer/readUInt8', (i) => page.readUInt8(i & 1023));
each('buffer/readDoubleLE', (i) => page.readDoubleLE(i & 1015));
each('buffer/readBigUInt64LE', (i) => page.readBigUInt64LE(i & 1015));
each('buffer/readUIntBE 6', (i) => page.readUIntBE(i & 1015, 6));
each('buffer/writeInt32LE', (i) => scratch.writeInt32LE(i, i & 1019));
each('buffer/writeUInt8', (i) => scratch.writeUInt8(i & 255, i & 1023));
each('buffer/writeUInt16BE', (i) => scratch.writeUInt16BE(i & 65535, i & 1021));
each('buffer/writeDoubleBE', (i) => scratch.writeDoubleBE(i, i & 1015));
each('buffer/copy', (i) => page.copy(scratch, i & 7, 0, 64));
each('buffer/fill', (i) => scratch.fill(i & 255));
each('buffer/isBuffer', (i) => Buffer.isBuffer(i & 1 ? page : numbers));
each('buffer/slice toString', (i) => page.toString('latin1', i & 7, (i & 7) + 16));

each('crypto/sha256', () => crypto.createHash('sha256').update('hello world').digest('hex'));
each('crypto/sha1, base64', () => crypto.createHash('sha1').update(short).digest('base64'));
each('crypto/md5', () => crypto.createHash('md5').update('hello world').digest('hex'));
each('crypto/hash', () => crypto.hash('sha256', 'hello world'));
each('crypto/sha256, 1000 bytes', () => crypto.createHash('sha256').update(lines).digest());
each('crypto/hmac', () => crypto.createHmac('sha256', 'a key').update('hello world').digest('hex'));
each('crypto/randomBytes', () => crypto.randomBytes(16));
each('crypto/randomInt', () => crypto.randomInt(1000));
each('crypto/getRandomValues', ((a) => () => crypto.getRandomValues(a))(new Uint8Array(16)));
each('crypto/timingSafeEqual', () => crypto.timingSafeEqual(short, short));

each('util/inspect object', () => util.inspect(plain));
each('util/inspect array', () => util.inspect(numbers));
each('util/inspect string', () => util.inspect('a string'));
each('util/inspect class', ((o) => () => util.inspect(o))(new Derived(1)));
each('util/format %s %d', (i) => util.format('%s is %d', 'a thing', i));
each('util/format %j %o', () => util.format('%j', plain));
each('util/format, rest', (i) => util.format('text', i, 'more'));
each('util/isDeepStrictEqual', ((o) => () => util.isDeepStrictEqual(plain, o))(structuredClone(plain)));
each('util/types', (i) => util.types.isDate(i & 1 ? record : record.when));
each('util/styleText', () => util.styleText('red', 'text'));
each('util/stripVTControlCharacters', () => util.stripVTControlCharacters('\x1b[31mtext\x1b[39m'));
each('assert/ok', (i) => assert.ok(i >= 0));
each('assert/strictEqual', (i) => assert.strictEqual(i, i));
each('assert/deepStrictEqual', ((o) => () => assert.deepStrictEqual(plain, o))(structuredClone(plain)));

const day = new Date(2026, 5, 7, 8, 9, 10);
each('date/now', () => Date.now());
each('date/new', () => new Date());
each('date/new, parts', (i) => new Date(2026, i % 12, 5, 10, 20, 30));
each('date/parse iso', () => Date.parse('2026-05-07T10:20:30.123Z'));
each('date/parse iso, local', () => Date.parse('2026-05-07T10:20:30'));
each('date/parse other', () => Date.parse('Thu, 07 May 2026 10:20:30 GMT'));
each('date/toISOString', (i) => new Date(i * 1e6).toISOString());
each('date/toString', (i) => new Date(i * 1e6).toString());
each('date/toUTCString', (i) => new Date(i * 1e6).toUTCString());
each('date/getters', () => day.getFullYear() + day.getMonth() + day.getDate() + day.getHours() + day.getMinutes());
each('date/setters', (i) => day.setDate(1 + i % 28) + day.setHours(i % 24));

const keys = Array.from({ length: 256 }, (_, i) => ({ i }));
bench('map/object keys', (n) => { const m = new Map(); for (let i = 0; i < n; i++) m.set(keys[i & 255], i); let s = 0; for (let i = 0; i < n; i++) s += m.get(keys[i & 255]); return s; });
bench('set/object keys', (n) => { const m = new Set(); let s = 0; for (let i = 0; i < n; i++) { const k = keys[i & 255]; if (m.has(k)) s++; else m.add(k); } return s; });
bench('map/grow', (n) => { let m; for (let i = 0; i < n; i++) { if (i % 100 === 0) m = new Map(); m.set(i, i); } return m.size; });
bench('map/delete', (n) => { const m = new Map(); for (let i = 0; i < n; i++) { m.set(i, i); if (i > 50) m.delete(i - 50); } return m.size; });
bench('weakmap/get-set', (n) => { const m = new WeakMap(); let s = 0; for (let i = 0; i < n; i++) { const k = keys[i & 255]; m.set(k, i); s += m.get(k); } return s; });
const small = new Map([['a', 1], ['b', 2], ['c', 3], ['d', 4]]);
each('map/of pairs', () => new Map([['a', 1], ['b', 2], ['c', 3]]));
each('map/for-of', () => { let s = 0; for (const [, v] of small) s += v; return s; });
each('map/forEach', () => { let s = 0; small.forEach((v) => { s += v; }); return s; });
each('map/spread keys', () => [...small.keys()]);
each('set/of an array', () => new Set(['a', 'b', 'c', 'a']));
each('set/spread', () => [...new Set([1, 2, 3, 1])]);

const tenth = numbers.slice(0, 10), pairs = [[1, 2], [3], [4, 5, 6]];
each('array/from, function', () => Array.from({ length: 10 }, (_, i) => i));
each('array/from, set', ((s) => () => Array.from(s))(new Set(tenth)));
each('array/from, map values', () => Array.from(small.values()));
each('array/from, array', () => Array.from(tenth));
each('array/flat', () => pairs.flat());
each('array/flatMap', () => tenth.flatMap((x) => [x, x]));
each('array/concat', () => tenth.concat(tenth));
each('array/slice', () => tenth.slice(2, 8));
each('array/splice', ((a) => (i) => { a.splice(5, 1, i); return a; })([...tenth]));
each('array/indexOf', (i) => numbers.indexOf(i % 100));
each('array/includes', (i) => numbers.includes(i % 100));
each('array/includes, strings', ((a) => () => a.includes('delta'))(['alpha', 'beta', 'gamma', 'delta']));
each('array/find', (i) => tenth.find((x) => x === i % 10));
each('array/findIndex', (i) => tenth.findIndex((x) => x === i % 10));
each('array/some', () => tenth.some((x) => x > 8));
each('array/every', () => tenth.every((x) => x < 10));
each('array/reduce', () => tenth.reduce((a, x) => a + x, 0));
each('array/join', () => tenth.join(','));
each('array/join, strings', ((a) => () => a.join('/'))(['alpha', 'beta', 'gamma', 'delta']));
each('array/reverse', ((a) => () => a.reverse())([...tenth]));
each('array/fill', ((a) => (i) => a.fill(i))([...tenth]));
each('array/at', (i) => numbers.at(-1 - i % 100));
each('array/entries', () => { let s = 0; for (const [i, x] of tenth.entries()) s += i * x; return s; });
each('array/unshift', ((a) => (i) => { a.unshift(i); return a.pop(); })([...tenth]));
each('array/toSpliced', () => tenth.toSpliced(1, 2));

each('object/entries', () => Object.entries(point));
each('object/values', () => Object.values(point));
each('object/fromEntries', () => Object.fromEntries(small));
each('object/assign', () => Object.assign({}, point, { v: 1 }));
each('object/freeze', () => Object.freeze({ a: 1, b: 2 }));
each('object/create', () => Object.create(point));
each('object/create, null', () => { const o = Object.create(null); o.a = 1; return o; });
each('object/defineProperty', (i) => Object.defineProperty({}, 'x', { value: i, enumerable: false }));
each('object/hasOwn', (i) => Object.hasOwn(point, i & 1 ? 'x' : 'q'));
each('object/hasOwnProperty', (i) => point.hasOwnProperty(i & 1 ? 'x' : 'q'));
each('object/toString', () => Object.prototype.toString.call(numbers));
each('object/getOwnPropertyDescriptor', () => Object.getOwnPropertyDescriptor(point, 'x'));
each('object/getOwnPropertyNames', () => Object.getOwnPropertyNames(point));
each('object/delete', (i) => { const o = { a: i, b: 2, c: 3 }; delete o.b; return o; });
bench('object/dictionary', (n) => { const o = {}; for (let i = 0; i < n; i++) { const k = 'k' + (i % 500); o[k] = (o[k] || 0) + 1; } return o; });
each('proxy/get', ((p) => () => p.x)(new Proxy(point, { get: (t, k) => t[k] })));
each('proxy/has and set', ((p) => (i) => { p.x = i; return 'x' in p; })(new Proxy({ x: 1 }, {})));
each('reflect/ownKeys', () => Reflect.ownKeys(point));
each('reflect/get', () => Reflect.get(point, 'x'));
each('reflect/construct', (i) => Reflect.construct(Base, [i]));

each('number/toString', (i) => (i * 1.1).toString());
each('number/toString, whole', (i) => String(i));
each('number/toString 16', (i) => i.toString(16));
each('number/toString 36', (i) => (i / 1e6).toString(36));
each('number/toFixed', (i) => (i / 7).toFixed(2));
each('number/parseInt', (i) => parseInt(i & 1 ? '12345' : '77px', 10));
each('number/parseFloat', (i) => parseFloat(i & 1 ? '3.14159' : '12.5em'));
each('number/of a text', (i) => Number(i & 1 ? '3.14159' : '12345'));
each('number/toLocaleString', (i) => i.toLocaleString());
each('math/random', () => Math.random());
each('math/max', (i) => Math.max(i, 5, 7));
each('math/max, spread', () => Math.max(...tenth));

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-'));
process.on('exit', () => fs.rmSync(folder, { recursive: true }));
const file = path.join(folder, 'file.txt'), none = path.join(folder, 'none'), out = path.join(folder, 'out');
fs.writeFileSync(file, 'some text in a file\n'.repeat(20));
each('fs/statSync', () => fs.statSync(file).size);
each('fs/statSync, none', () => fs.statSync(none, { throwIfNoEntry: false }));
each('fs/statSync, throws', () => { try { fs.statSync(none); } catch (e) { return e.code; } });
each('fs/existsSync', (i) => fs.existsSync(i & 1 ? file : none));
each('fs/accessSync', () => fs.accessSync(file));
each('fs/readFileSync', () => fs.readFileSync(file));
each('fs/readFileSync, utf8', () => fs.readFileSync(file, 'utf8'));
each('fs/writeFileSync', () => fs.writeFileSync(out, 'some text'));
each('fs/readdirSync', () => fs.readdirSync(folder));
each('fs/readdirSync, types', () => fs.readdirSync(folder, { withFileTypes: true }));
each('fs/realpathSync', () => fs.realpathSync(file));
each('fs/open and read', () => { const fd = fs.openSync(file, 'r'); const k = fs.readSync(fd, scratch, 0, 100, 0); fs.closeSync(fd); return k; });
bench('fs/promises.readFile', async (n) => { let x; for (let i = 0; i < n; i++) x = await fs.promises.readFile(file, 'utf8'); return x; });
bench('fs/promises.stat', async (n) => { let x; for (let i = 0; i < n; i++) x = await fs.promises.stat(file); return x; });
bench('fs/readFile', (n) => new Promise((resolve) => { const next = (e, d) => (n-- > 0 ? fs.readFile(file, next) : resolve(d)); next(); }));

each('path/join', (i) => path.join('/home/user', 'project', i & 1 ? '../other' : 'lib', 'index.js'));
each('path/resolve', (i) => path.resolve('/home/user/project', i & 1 ? './lib/a.js' : '../b.js'));
each('path/resolve, relative', () => path.resolve('lib/a.js'));
each('path/dirname', () => path.dirname(file));
each('path/basename', () => path.basename('/home/user/project/index.js', '.js'));
each('path/extname', () => path.extname('/home/user/project/index.js'));
each('path/normalize', () => path.normalize('/home//user/./project/../index.js'));
each('path/relative', () => path.relative('/home/user/project/lib', '/home/user/project/test/a.js'));
each('path/parse', () => path.parse('/home/user/project/index.js'));
each('path/isAbsolute', (i) => path.isAbsolute(i & 1 ? '/a' : 'a'));

each('error/stack', () => new Error('text').stack);
each('error/class', ((E) => (i) => new E(i))(class E extends Error { constructor(m) { super(m); this.name = 'E'; } }));
each('error/captureStackTrace', () => { const o = {}; Error.captureStackTrace(o); return o; });
each('events/once', ((e) => () => { let k = 0; e.once('x', () => { k++; }); e.emit('x'); return k; })(new EventEmitter()));
each('events/new', () => { const e = new EventEmitter(); e.on('a', empty); return e; });
each('events/EventTarget', ((t) => { t.addEventListener('x', empty); return () => t.dispatchEvent(new Event('x')); })(new EventTarget()));
each('events/AbortController', () => { const c = new AbortController(); c.signal.addEventListener('abort', empty); c.abort(); return c; });
each('async/AsyncLocalStorage', ((s) => (i) => s.run(i, () => s.getStore()))(new AsyncLocalStorage()));
bench('async/Promise.all', async (n) => { let x; for (let i = 0; i < n; i++) x = await Promise.all([1, Promise.resolve(2), 3]); return x; });
bench('async/for await', async (n) => { async function* g() { for (let i = 0; i < n; i++) yield i; } let s = 0; for await (const x of g()) s += x; return s; });
bench('async/queueMicrotask', (n) => new Promise((resolve) => { const next = () => (n-- > 0 ? queueMicrotask(next) : resolve()); next(); }));
each('timers/setTimeout, clear', () => clearTimeout(setTimeout(empty, 1000)));
each('process/env', () => process.env.PATH);
each('process/hrtime', () => process.hrtime());
each('process/hrtime.bigint', () => process.hrtime.bigint());
each('process/performance.now', () => performance.now());
each('process/memoryUsage', () => process.memoryUsage().heapUsed);
each('process/cwd', () => process.cwd());
each('module/require, loaded', () => require('node:path'));
bench('stream/for await', async (n) => { let s = 0; for await (const c of Readable.from((function* () { for (let i = 0; i < n; i++) yield chunk; })())) s += c.length; return s; });
bench('stream/pipe', (n) => new Promise((resolve) => {
  let i = 0;
  new Readable({ read() { this.push(i++ < n ? chunk : null); } }).pipe(new Writable({ write(c, e, cb) { cb(); } })).on('finish', resolve);
}));

// ---- measuring
const SAMPLE_US = 12000;
const SAMPLES = 4;
const cpu = () => { const u = process.cpuUsage(); return u.user + u.system; };

async function measure(fn) {
  // find a count that takes long enough to time
  let n = 64;
  let took = 0;
  for (;;) {
    const t = cpu();
    await fn(n);
    took = cpu() - t;
    if (took >= SAMPLE_US / 4 || n > 1e8) break;
    n *= 4;
  }
  // Some do a thousand at once, so there is a least number; and the first rounds may only have been slow because code was made: look again.
  const enough = () => { n = Math.max(4000, Math.round(n * SAMPLE_US / Math.max(took, 1))); };
  enough();
  for (let i = 0; i < 2; i++) {
    const t = cpu();
    await fn(n);
    took = cpu() - t;
    enough();
  }
  let best = Infinity;
  for (let i = 0; i < SAMPLES; i++) {
    const t = cpu();
    await fn(n);
    best = Math.min(best, cpu() - t);
  }
  return best * 1000 / n;
}

(async () => {
  const only = process.argv.slice(2);
  const results = {};
  for (const { name, fn } of benches) {
    if (only.length && !only.some((p) => name.startsWith(p))) continue;
    results[name] = +(await measure(fn)).toFixed(1);
  }
  console.log(JSON.stringify(results));
})();
