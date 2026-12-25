print(1 + 2);
var s = "hello";
print(s + " world", typeof s, s.length);
function fib(n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }
print(fib(20));
let a = [1, 2, 3].map(x => x * 2);
print(a.join(","), a.length);
const o = { x: 1, y: [1, 2], get z() { return this.x + 1; } };
print(o.z, Object.keys(o));
try { null.x } catch (e) { print(e instanceof TypeError, e.message); }
for (const v of [10, 20]) print(v);
let [p, q = 5, ...r] = [1, undefined, 3, 4];
print(p, q, r);
let { x, ...rest } = o;
print(x, JSON === undefined);
