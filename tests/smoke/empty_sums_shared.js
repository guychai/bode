// A sum with an empty text gives the other text itself. Whoever has that keeps it as it was, however the variables it came from go on to grow
'use strict';
const assert = require('assert');
const N = 3000;
const long = 'some text that is longer than what is remembered, ';

// a variable that functions share takes over the text of another one that grows
{
  let a = '', b = '';
  const push = (s) => { b += s; }, take = () => { a += b; }, clear = () => { a = ''; b = ''; };
  for (let i = 0; i < N; i++) {
    clear();
    push(long); push('x'); push('y');
    take();
    push('z');
    assert.strictEqual(a, long + 'xy');
    assert.strictEqual(b, long + 'xyz');
  }
}
// both ways round, and through more than one step
{
  let a = '', b = '', c = '';
  const one = (s) => { a += s; }, two = () => { b += a; }, three = () => { c += b; }, more = (s) => { b += s; };
  for (let i = 0; i < N; i++) {
    a = ''; b = ''; c = '';
    one(long); one('1'); two(); three(); one('2'); more('3'); one('4');
    assert.strictEqual(a, long + '124');
    assert.strictEqual(b, long + '13');
    assert.strictEqual(c, long + '1');
  }
}
// what a function gives as `r + ''` or `'' + r` is the caller's, and may go on there in two ways
{
  const make = (n) => { let r = ''; for (let i = 0; i < n; i++) r += 'ab' + i; return r + ''; };
  const front = (n) => { let r = ''; for (let i = 0; i < n; i++) r += 'ab' + i; return '' + r; };
  const more = (n, e) => { let r = ''; for (let i = 0; i < n; i++) r += 'ab' + i; return r + e + 'end'; };
  const on = (t, s) => { let r = t; r += s; r += s; return r; };
  let want = '';
  for (let i = 0; i < 9; i++) want += 'ab' + i;
  for (let i = 0; i < N; i++) for (const f of [make, front]) {
    const k = f(9), x = on(k, 'x'), y = on(k, 'y');
    assert.strictEqual(k, want);
    assert.strictEqual(x, want + 'xx');
    assert.strictEqual(y, want + 'yy');
  }
  for (let i = 0; i < N; i++) {
    const k = more(9, ''), x = on(k, 'x');
    assert.strictEqual(k, want + 'end');
    assert.strictEqual(x, want + 'endxx');
  }
}
// a text kept under way
{
  const f = (e) => {
    const kept = [];
    let r = '', q = '';
    for (let i = 0; i < 12; i++) {
      r += 'ab' + i;
      q = '' + r; kept.push(q);
      q = r + e; kept.push(q);
      q = `${e}${r}`; kept.push(q);
      q = e; q += r; kept.push(q); q += '!';
      r += e;
    }
    return kept;
  };
  const want = f('').slice();
  let r = '';
  for (let i = 0; i < 12; i++) { r = [r, 'ab', i].join(''); for (let j = 0; j < 4; j++) assert.strictEqual(want[i * 4 + j], r); }
  for (let i = 0; i < 400; i++) assert.deepStrictEqual(f(''), want);
}
// arrow functions whose value is the sum
{
  let out = '';
  const kept = [], put = (s) => out += s, same = () => out + '', begun = () => '' + out;
  for (let i = 0; i < N; i++) {
    out = '';
    put(long);
    const a = same(), b = begun(), c = put('');
    put('1');
    const d = put('2');
    put('3');
    assert.strictEqual(a, long); assert.strictEqual(b, long); assert.strictEqual(c, long);
    assert.strictEqual(d, long + '12');
    assert.strictEqual(out, long + '123');
  }
}
console.log('ok');
