'use strict';
// Elements by an index that is known to be an integer, where the shared code finds them: behind the end, in holes, below 0, far away, in what is no array.
const out = [];
const say = (name, v) => out.push(name + ' ' + (typeof v === 'string' ? v : JSON.stringify(v)));
const attempt = (f) => { try { return f(); } catch (e) { return e.name + ': ' + e.message; } };
const hot = (f, ...args) => { let r; for (let i = 0; i < 300; i++) r = attempt(() => f(...args)); return r; };

const up = (make, n) => { const b = make(); for (let i = 0; i < n; i++) b[i] = i; return b; };
const down = (make, from) => { const b = make(); for (let i = from; i >= -2; i--) b[i] = i; return b; };
const steps = (make, n, by) => { const b = make(); for (let i = 0; i < n; i += by) { b[i] = i; b[i + 1] = -i; } return b; };
const show = (b) => [Object.keys(b).join(), b.length, 0 in b, b[1], b[-1]].map(String).join(' | ');
const makers = {
  empty: () => [], sized: () => new Array(20), filled: () => new Array(20).fill('x'), holes: () => [1, , 3, , , 6],
  object: () => ({}), none: () => Object.create(null), args: () => (function () { return arguments; })(1, 2, 3),
  bytes: () => new Uint8Array(12), doubles: () => new Float64Array(12), closure: () => () => 1,
  frozen: () => Object.freeze([1, 2, 3]), sealed: () => Object.seal([1, 2, 3]), closed: () => Object.preventExtensions([1, 2, 3]),
  short: () => Object.defineProperty([1, 2, 3], 'length', { writable: false }),
  fixed: () => Object.defineProperty([1, 2, 3], 1, { value: 9, writable: false }),
  setter: () => Object.defineProperty([1, 2, 3], 4, { set(v) { this.seen = v; }, get() { return 'got'; }, configurable: true }),
  other: () => Object.setPrototypeOf([1, 2], { 3: 'three', get 4() { return 'four'; } }),
  own: () => new (class extends Array {})(), string: () => new String('abc'),
  proxy: () => new Proxy([1, 2], {}),
};
for (const [name, make] of Object.entries(makers)) {
  for (const [how, f, ...args] of [['up', up, 14], ['down', down, 13], ['steps', steps, 16, 3]]) {
    const r = hot(f, make, ...args);
    say(name + ' ' + how, typeof r === 'string' ? r : show(r));
  }
}

// reads: the index goes over both ends
const read = (b, from, to) => { let s = ''; for (let i = from; i < to; i++) s += b[i] + ','; return s; };
for (const [name, make] of Object.entries(makers)) say('read ' + name, hot(read, make(), -2, 8));
const far = (b, i, by) => { let s = 0; for (let k = 0; k < 6; k++) { i = i + by | 0; b[i] = k; s += b[i] + (b[i + 1] === undefined ? 1 : 0); } return s; };
for (const by of [1, -1, 0x1fffffff, 0x20000000, 0x7fffffff, -0x80000000]) { say('far ' + by, hot(far, {}, 0, by)); const b = []; say('far list ' + by, hot(far, b, 0, by)); say('keys', Object.keys(b).join()); say('length', b.length); }
const big = (b, i) => { for (let k = 0; k < 4; k++) { i += 1073741823; b[i] = k; } return Object.keys(b).join(); };
say('big', hot(big, [], 1)); say('big object', hot(big, {}, 1));

// a constant index, and one whose sum has just been made
const constant = (b) => { b[0] = 1; b[1] = 2; b[2] = b[0] + b[1]; return b; };
say('constant', hot(() => constant([])));
const sums = (n) => { const b = []; for (let i = 0; i < n; i++) b[i * 2 + 1 - i - 1] = b[i - 1] === undefined ? 1 : b[i - 1] + b.length; return b; };
say('sums', hot(sums, 12));

// arrays that grow in a loop, under two names, while others look at them, take away from them or stop them
const same = (n) => { const b = [], c = b, d = []; let s = 0; for (let i = 0; i < n; i++) { b[i] = i; c[i + 1] = -i; d[i] = c.length; s += b[i] + c[i + 1] + b.length; b.length = i + 1; } return [s, b.length, d.join()]; };
say('two names', hot(same, 12));
const fall = (n) => { const b = []; let s = 0; for (let i = 0; i < n; i++) { b[b.length] = i; if (i % 3 === 2) s += b.pop(); if (i % 5 === 4) b.shift(); if (i === 17) b.push('x'); s += b.length; } return [s, b.join()]; };
say('taken away', hot(fall, 40));
const kinds = (n) => { const b = new Array(n); for (let i = 0; i < n; i++) b[i] = i % 5 === 0 ? 'a' + i : i % 5 === 1 ? { i } : i % 5 === 2 ? i / 4 : i % 5 === 3 ? undefined : i > 6; return b; };
say('kinds', hot(kinds, 24));
const stopped = (n, stop) => { const b = []; let e = ''; try { for (let i = 0; i < n; i++) { if (i === 9) stop(b); b[i] = i; } } catch (x) { e = x.message; } return [b.length, e, Object.keys(b).join()]; };
say('frozen in the loop', hot(stopped, 14, Object.freeze));
say('closed in the loop', hot(stopped, 14, Object.preventExtensions));
say('length fixed', hot(stopped, 14, (b) => Object.defineProperty(b, 'length', { writable: false })));
say('another prototype', hot(stopped, 14, (b) => Object.setPrototypeOf(b, { get 10() { return 1; } })));
say('a number as a property', hot(stopped, 14, (b) => Object.defineProperty(b, 11, { value: 5, writable: false, configurable: true })));
say('far', hot(stopped, 14, (b) => { b[4000] = 1; b.length = 4000; }));
const copy = (a, n) => { const b = new Array(n); for (let i = 0; i < n; i++) b[i] = a[i]; return b; };
say('copy', hot(copy, [1, , 3, 'x', 0.5, null], 8)); say('holes of a copy', 1 in copy([1, , 3], 3));
const grid = (n) => { const g = new Array(n); for (let i = 0; i < n; i++) { g[i] = new Array(n); for (let k = 0; k < n; k++) g[i][k] = i * k; } return g; };
say('grid', hot(grid, 5));
const self = (n) => { const b = [1]; for (let i = 1; i < n; i++) b[i] = b[i - 1] + b.length; return b; };
say('of itself', hot(self, 20));
const inner = (b, x) => { b[b.length] = x; return b.length; }, outer = (n) => { const b = []; let s = 0; for (let i = 0; i < n; i++) s += inner(b, i) + b[i]; return [s, b.length]; };
say('in a call', hot(outer, 30));

// elements in the prototype
const plain = (n) => { const b = []; for (let i = 0; i < n; i++) b[i] = i; return b.length + ' ' + b[2] + ' ' + b[n]; };
say('plain', hot(plain, 6));
Object.defineProperty(Array.prototype, 3, { get() { return 'proto'; }, set(v) { this.was = v; }, configurable: true });
say('with a setter', hot(plain, 6));
say('and', hot(() => { const b = up(() => [], 6); return show(b) + ' ' + b.was; }));
delete Array.prototype[3];
Array.prototype[8] = 'eight';
say('with a value', hot(plain, 8));
say('over it', hot(plain, 12));
delete Array.prototype[8];
say('plain again', hot(plain, 6));

let hash = 0;
const long = (n) => { const b = new Array(n); for (let i = 0; i < n; i++) b[i] = i * 3; const c = []; for (let i = n - 1; i >= 0; i--) c[n - 1 - i] = b[i]; return c; };
for (const n of [1, 7, 8, 9, 100, 5000, 40000]) { const c = long(n); for (let i = 0; i < c.length; i++) hash = (hash * 31 + c[i]) | 0; say('long ' + n, [c.length, c[0], c[n - 1], hash]); }
console.log(out.join('\n'));
