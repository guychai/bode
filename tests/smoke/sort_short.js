// sort and toSorted in hot loops, where machine code calls them itself: arrays that are short or not, with and without a function, holes, and what is no array.
'use strict';
const assert = require('node:assert');
const N = 30000, up = (a, b) => a - b;
function same(name, f, ...expected) { for (let i = 0; i < N; i++) { const r = f(i); if (String(r) !== expected[i % expected.length]) assert.strictEqual(`${name} ${i}: ${r}`, `${name} ${i}: ${expected[i % expected.length]}`); } }
const some = (i) => [[], [3], [3, 1], [10, 9, 1], [5, 4, 3, 2, 1, 0, 9, 8, 7, 6]][i % 5];
same('sort', (i) => some(i).sort(), '', '3', '1,3', '1,10,9', '0,1,2,3,4,5,6,7,8,9');
same('function', (i) => some(i).sort(up), '', '3', '1,3', '1,9,10', '0,1,2,3,4,5,6,7,8,9');
same('toSorted', (i) => some(i).toSorted(), '', '3', '1,3', '1,10,9', '0,1,2,3,4,5,6,7,8,9');
same('toSorted, function', (i) => some(i).toSorted(up), '', '3', '1,3', '1,9,10', '0,1,2,3,4,5,6,7,8,9');
same('one first', (i) => (i < N - 100 ? [i % 2] : [2, i % 2, 1]).sort(up).length, ...Array.from({ length: N }, (_, i) => (i < N - 100 ? '1' : '3')));
same('holes', () => [, 2, undefined, 1].sort().length + ':' + (3 in [, 2, undefined, 1].sort()), '4:false');
same('one hole', () => { const a = [,]; return a.sort() === a && !(0 in a) && 0 in a.toSorted(); }, 'true');
same('sparse', () => { const a = [2]; a.length = 5; a[4] = 1; return `${a.sort(up)}|${a.length}`; }, '1,2,,,|5');
same('like', () => Array.prototype.sort.call({ length: 2, 0: 'b', 1: 'a' })[0], 'a');
same('kept', (i, a = [7]) => a.sort() === a && a.toSorted() !== a, 'true');
let told = 0;
same('throws', (i) => { try { return (i % 2 ? [1] : [2, 1]).sort(() => { throw new Error('x'); }); } catch (e) { told++; return e.message; } }, 'x', '1');
assert.strictEqual(told, N / 2);
same('no function', (i) => { try { return [1].sort(i % 2 ? null : undefined); } catch (e) { return e.name; } }, '1', 'TypeError');
same('frozen', (i) => { const a = i % 2 ? [1] : [2, 1]; Object.freeze(a); try { return a.sort(); } catch (e) { return e.name; } }, 'TypeError', '1');
// others take no function, and say so
for (const name of ['map', 'forEach', 'filter', 'reduce', 'some', 'every', 'find', 'findIndex']) same(name, () => { try { return [1][name](); } catch (e) { return e.message; } }, 'undefined is not a function');
// a function that sorts in between, and one that is called by it
same('nested', (i) => some(i).sort((a, b) => [b, a].sort(up)[0] === a ? -1 : [1].sort(up)[0]), '', '3', '1,3', '1,9,10', '0,1,2,3,4,5,6,7,8,9');
console.log('done');
