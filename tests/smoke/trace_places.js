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
