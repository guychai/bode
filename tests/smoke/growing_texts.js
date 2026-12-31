// `r += x` in hot code, where the text in `r` grows in its place as long as nobody else has it: every other use of `r` must keep the text that it saw. Also parts of texts that
// go right behind a sum, templates with such parts, and changed methods.
const assert = require('assert');
const src = 'The <b>quick</b> & "brown" fox \u{1F600} jumps over it, and '.repeat(5);
const linked = (a, b) => a + b;
let kept = [];
const plain = (list) => { let n = 0; for (const s of list) n += s.length; const u = new Array(n); let k = 0; for (const s of list) for (let i = 0; i < s.length; i++) u[k++] = s.charCodeAt(i); let out = []; for (let i = 0; i < n; i += 100) out.push(String.fromCharCode(...u.slice(i, i + 100))); return out.join(''); };
const same = (got, want, what) => { if (got !== want || got.length !== want.length) assert.fail(`${what}: ${JSON.stringify(got)} is not ${JSON.stringify(want)}`); };

// each round gives the same, whoever holds what was there before
const ways = {
  escape(t) { let r = '', last = 0; for (let i = 0; i < t.length; i++) { let e; switch (t.charCodeAt(i)) { case 34: e = '&quot;'; break; case 38: e = '&amp;'; break; case 60: e = '&lt;'; break; case 62: e = '&gt;'; break; default: continue; } if (last !== i) r += t.substring(last, i); last = i + 1; r += e; } return last !== t.length ? r + t.substring(last) : r; },
  held(t) { let r = ''; const all = []; for (let i = 0; i < 40; i++) { r += t.slice(i, i + 3); all.push(r); r += i; } return all.join('|') + r; },
  heldAtTimes(t) { let r = 'x', was = ''; const all = []; for (let i = 0; i < 60; i++) { r += t[i]; if (i % 7 === 3) { was = r; all.push(was); } r += '-'; if (i % 11 === 5) all.push(was); } return all.join('|') + r + was; },
  asKey(t) { const o = {}; let r = ''; for (let i = 0; i < 40; i++) { r += t.charAt(i); if (i % 5 === 0) o[r] = i; } return Object.keys(o).join('|') + JSON.stringify(o); },
  looked(t) { let r = ''; for (let i = 0; i < 50; i++) { if (r) r += ', '; if (r.length > 60) r += '!'; if (r === 'T') r += '?'; if (typeof r !== 'string') return 'no'; r += t.substring(i, i + 1); } return r + r.length; },
  twoAtOnce(t) { let a = '', b = 'b'; for (let i = 0; i < 40; i++) { a += t.slice(i, i + 5); b += a.length; b += t.slice(i + 1, i + 2); if (i % 9 === 8) { const c = a; a = b; b = c; } } return a + '|' + b; },
  chains(t) { let r = ''; for (let i = 0; i < 40; i++) { r = r + '<' + t.slice(i, i + 4) + '>'; r = r + i; } return r; },
  templates(t) { let r = ''; for (let i = 0; i < 30; i++) { r += `<${t.slice(i, i + 9)} ${i}${t.substring(i + 4, i)}>`; const s = `${t.slice(0, i)}|${t.slice(i, i + 40)}`; r += s.length; r += s.slice(-3); } return r; },
  ends(t) { let r = 'begin'; for (const [a, b] of [[0, 3], [3, 0], [-5, -1], [5, 1], [-3], [1e9], [-1e9, 4], [2, 2], [7, 1e9], [0, 200], [0.9, 3.7], [NaN, 2]]) { r += t.slice(a, b); r += t.substring(a, b); r += t.substr(a, b); r += '.'; } return r; },
  parts(t) { let r = ''; const s = linked(t, t).slice(3); for (let i = 0; i < 20; i++) { r += s.slice(i * 9, i * 9 + 7); r += linked(s, 'end').slice(-5); } return r; },
  nested(t) { let r = ''; for (let i = 0; i < 12; i++) r += ways.escape(t.slice(i * 4, i * 4 + 20)); return r; },
  again(t) { let r = ''; for (let i = 0; i < 30; i++) { r += t.slice(i, i + 6); if (r.length > 50) { kept.push(r); r = ''; } } kept.push(r); const all = kept.join('|'); kept = []; return all; },
  goesOut(t) { let r = ''; const get = (x) => { kept.push(x); return x; }; for (let i = 0; i < 40; i++) { r += t.slice(i, i + 2); if (i % 6 === 5) get(r); r += '_'; } const all = kept.join('|'); kept = []; return all + r; },
  long(t) { let r = t + t + t; for (let i = 0; i < 40; i++) { r += t.slice(i); r += t.slice(i, i + 130); r += '+'; } return r; },
  numbers(t) { let r = 0; for (let i = 0; i < 20; i++) r += i; r += t.slice(0, 2); r += 1.5; r += null; r += true; r += undefined; return r; },
  param(t) { const f = (r, n) => { for (let i = 0; i < n; i++) r += t.slice(i, i + 2); return r; }; const a = linked('a', 'b' + t[0]); return f(a, 20) + '|' + f(a, 9) + '|' + f('', 3) + '|' + a; },
  sloppy: Function('t', 'var r = arguments[0].slice(0, 5); for (var i = 0; i < 30; i++) { r += t.slice(i, i + 2); t += "x"; } return r + arguments[0].length + t.length;'),
  // as programs that make others small write it, with a last sum of a variable that nobody reads again
  small(t) { var m, r = '', i = 0, last = 0; for (; i < t.length; i++) { switch (t.charCodeAt(i)) { case 34: m = '&quot;'; break; case 38: m = '&amp;'; break; default: continue; } last !== i && (r += t.slice(last, i)); last = i + 1; r += m; } t = last !== i ? r + t.slice(last, i) : r; return t; },
  lastSum(t) { let all = ''; for (let i = 0; i < 9; i++) { let r = ''; for (let k = 0; k < i; k++) r += t.slice(k, k + 3); const a = r + t.slice(i, i + 4) + i + t.slice(1, 3); let q = 'q'; for (let k = 0; k < i; k++) q += t.slice(k, k + 30); const b = q + '', c = b; const d = b + 'd'; q += 'more'; kept.push(a, b, d); i & 1 ? all += a : all += c; i > 4 || (all += q); } const s = kept.join('|'); kept = []; return s + all; },
  readAgain(t) { let r = ''; for (let i = 0; i < 20; i++) { r += t.slice(i, i + 5); const a = r + t.slice(i, i + 2); const b = r + '!' + t.slice(0, 4); r += '-'; kept.push(a, b); if (i % 8 === 7) { const e = r + ''; r = ''; r += e + 'e'; kept.push(e); } } const s = kept.join('|'); kept = []; return s + r; },
  returned(t) { const f = () => { let r = ''; for (let i = 0; i < 9; i++) r += t.slice(i, i + 9); kept.push(r); return r; }; let x = f(); const y = x; x += t.slice(0, 3); x += 'z'; return x + y + kept.pop(); },
  destructured(t) { let r = ''; for (let i = 0; i < 20; i++) { r += t.slice(i, i + 4); const { length, [0]: first } = r; const o = { r }, [c] = r; r += '.'; kept.push(o.r); if (c !== first || length !== o.r.length) return 'no'; } const all = kept.join(''); kept = []; return all + r; },
};
const slow = {
  escape: (t) => plain([...t].map((c) => ({ '"': '&quot;', '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] ?? c)),
};
const want = {};
for (const k in ways) { const f = Function('ways', 'linked', 'kept', `return (${String(ways[k]).replace(/^(?!function|\()(\w+)\(/, 'function $1(')})`); want[k] = ways[k](src); }
for (const k in slow) same(want[k], slow[k](src), k);
let some = [];
for (const k in ways) for (let i = 0; i < 700; i++) { const got = ways[k](src); if (i % 50 === 0) some.push([k, got]); if (got !== want[k]) same(got, want[k], `${k}, round ${i}`); }
for (const [k, got] of some) same(got, want[k], `${k} later`);

// what throws in the middle of a sum leaves the variable as it was
const bad = { toString() { throw new Error('no'); } };
const thrown = (t, x) => { let r = 'r'; for (let i = 0; i < 9; i++) { r += t.slice(i, i + 3); try { r = r + 'a' + x; } catch { r += '!'; } try { r += `${x}`; } catch { r += '?'; } } return r; };
for (let i = 0; i < 3000; i++) { const got = thrown('abcdefghijkl', i % 5 === 4 ? bad : 'x'); const w = i % 5 === 4 ? 'rabc!?bcd!?cde!?def!?efg!?fgh!?ghi!?hij!?ijk!?' : 'rabcaxxbcdaxxcdeaxxdefaxxefgaxxfghaxxghiaxxhijaxxijkaxx'; if (got !== w) assert.fail(got); }
// objects that become texts while the sum waits for them
const talks = (t) => { let r = 'r'; const o = { toString() { return ways.escape(t.slice(0, 9)); } }; for (let i = 0; i < 9; i++) { r += t.slice(i, i + 3); r += o; r = r + o + t[i]; } return r; };
const talk = talks(src); for (let i = 0; i < 2000; i++) same(talks(src), talk, 'talks');
// generators and async functions
function* steps(t) { let r = ''; for (let i = 0; i < 30; i++) { r += t.slice(i, i + 3); r += yield r; r += ','; } return r; }
const walk = () => { const all = []; const g = steps(src); let s = g.next(); while (!s.done) { all.push(s.value); s = g.next(all.length); } return all.join('|') + s.value; };
const walked = walk(); for (let i = 0; i < 500; i++) same(walk(), walked, 'generator');
assert.strictEqual(walked.length, 2675);
const waits = async (t) => { let r = ''; const all = []; for (let i = 0; i < 20; i++) { r += t.slice(i, i + 3); all.push(r); r += await i; r += '.'; } return all.join('|') + r; };
(async () => {
  const w = await waits(src);
  for (let i = 0; i < 300; i++) same((await Promise.all([waits(src), waits(src)]))[1], w, 'async');
  // changed methods, in code that is warm
  const { slice, substring, substr, charAt } = String.prototype;
  const ends = (n) => { let r = 'x'; for (let i = 0; i < n; i++) r += 'ab'; const e = n & 1 ? r + '' : r + src.slice(5, 5); const was = e; let g = e; g += 'more'; g += 'and'; if (was !== e || e.length !== 1 + 2 * n || g.length !== e.length + 7) assert.fail(`${was} ${g}`); return e; };
  for (let i = 0; i < 6000; i++) same(ends(i % 70), 'x' + 'ab'.repeat(i % 70), 'ends');
  const cut = (t) => { let r = ''; for (let i = 0; i < 5; i++) { r += t.slice(i, i + 1); r += t.substring(i, i + 1); r += t.charAt(i); r += t.substr(i, 1); r += `<${t.slice(i, i + 1)}>`; } return r; };
  const cuts = cut('abcdef'); for (let i = 0; i < 3000; i++) same(cut('abcdef'), cuts, 'cut');
  const other = (name, mark) => { String.prototype[name] = function(...a) { return mark; }; };
  other('slice', 'S'); assert.ok(cut('abc').startsWith('Saaa<S>')); String.prototype.slice = slice; same(cut('abcdef'), cuts, 'slice');
  other('substring', 5); assert.ok(cut('abc').startsWith('a5aa<a>')); String.prototype.substring = substring; same(cut('abcdef'), cuts, 'substring');
  other('charAt', null); assert.ok(cut('abc').startsWith('aanulla<a>')); String.prototype.charAt = charAt; same(cut('abcdef'), cuts, 'charAt');
  other('substr', ''); assert.ok(cut('abc').startsWith('aaa<a>')); String.prototype.substr = substr; same(cut('abcdef'), cuts, 'substr');
  // `this` that is an object, whose text is asked for by the method
  class Text extends String { slice(a, b) { return `[${super.slice(a, b)}]`; } }
  assert.strictEqual(cut(new Text('abcdef')).slice(0, 6), '[a]aaa');
  console.log('ok');
})();
