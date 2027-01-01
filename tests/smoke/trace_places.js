// Methods of DataView have their prototype in front of their name in traces, whatever that name is now.
const view = new DataView(new ArrayBuffer(16));
const at = { valueOf() { console.log(new Error().stack.split('\n')[2].trim()); return 0; } };
view.getInt8(at);
view.setFloat64(0, at);
view.setBigUint64(at, 1n);
view.other = view.getUint16;
view.other(at);
Object.defineProperty(DataView.prototype.setInt32, 'name', { value: 'renamed' });
view.setInt32(at, 1);
new (class Mine extends DataView {})(new ArrayBuffer(8)).getInt8(at);
try { DataView.prototype.getInt8.call({}, 0); } catch (err) { console.log(err.stack.split('\n').slice(0, 2).join('')); }
try { view.getInt8(99); } catch (err) { console.log(err.stack.split('\n').slice(0, 2).join('')); }
try { view.setFloat16(99, 1); } catch (err) { console.log(err.stack.split('\n').slice(0, 2).join('')); }
// what fails in the arguments of a call is reported where the function is named, if that is declared
for (const text of ['class A extends f(f(nope())) {}', 'f(class extends f(nope()) {})', '1; class A extends f(nope()) {}', 'class A extends f(1, nope(1)) {}', 'x = {a: class extends f(nope()) {}}', '1+f(nope())', 'f(1)+f(nope())', 'f(f(f(nope())))', 'x||f(nope())', 'x[f(nope())]=1', 'x+=f(nope())', '1+parseInt(nope())', 'let g=f; return 1+g(nope())', '((a=f(nope()))=>1)()', 'switch(1){case f(nope()):}']) {
  try { new Function('f', 'x', text)(() => class {}); } catch (err) { console.log(/<anonymous>:\d+:\d+/.exec(err.stack)[0]); }
}
// optional calls are at their parentheses, and what a pattern reads is where it goes to
for (const text of ['f?.()', '  f?.(1)', 'o.m?.()', 'o?.m()', 'o?.m?.(1)', 'return o.m?.()', '(null, o).m?.()', 'const {x} = o', 'const {x: y} = o', 'const {a, x: y = 1} = o', 'const {x: {z}} = o', 'let y; ({x: y} = o)', 'let y = {}; ({x: y.z} = o)',
  'const {a, ...r} = p', 'const {...r} = p', 'const {"x": y} = o', 'const {["x"]: y} = o', 'function g({x: y}) {} g(o)', 'const {a: {b}} = o', 'const {a: [q]} = o', 'const {x, ...z} = o', '({a: o.set} = o)', '({a: o.set = 1} = {})', 'const {a: q = f()} = o']) {
  const fail = () => { throw new Error('no'); };
  const o = { get x() { return fail(); }, m: fail, set set(v) { fail(); } }, p = new Proxy({}, { ownKeys: fail });
  try { new Function('f', 'o', 'p', text)(fail, o, p); } catch (err) { console.log(text, /<anonymous>:3:\d+/.exec(err.stack)?.[0]); }
}
for (const text of ['const k = 1; ({v: k} = o)', '({v: k} = o); let k', 'const k = 1; ({v: k = 2} = o)', '({v: (o.set)} = o)', '({v: o["set"]} = o)', '({v: o.set = 1} = {})', '({...o.set} = {})', '({v: undefined.x} = o)', '({v: {w: o.set}} = {v: {}})', '({v: [o.set]} = {v: [1]})',
  '"use strict"; ({v: nope} = o)', 'const k = 1; [k] = [1]', 'const k = 1; [k] = o.list', '[o.set] = [1]', '[p, o.set] = o.list', '({["set"]: o.set} = o)', '({1: o.set} = o)']) {
  try { new Function('o', 'p', text)({ set set(v) { throw new Error('no'); }, list: [1, 2] }); } catch (err) { console.log(text, err.name, /<anonymous>:3:\d+/.exec(err.stack)?.[0]); }
}
