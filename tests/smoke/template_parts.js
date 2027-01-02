// Templates with many parts, which are put together at once: texts of all lengths and kinds, in which order things happen, and what goes wrong in the middle.
const assert = require('assert');

const join = (...parts) => { let s = ''; for (const p of parts) s += String(p); return s; };
const row = (a, b, c, d) => `<li id="${a}">${b} ${c}, ${d}</li>`;
const bare = (a, b, c, d) => `${a}${b}${c}${d}`;
const grown = (a, b) => `${a}-${b}-${a}-${b}`;
const same = (a, b, c, d) => {
  assert.strictEqual(row(a, b, c, d), join('<li id="', a, '">', b, ' ', c, ', ', d, '</li>'));
  assert.strictEqual(bare(a, b, c, d), join(a, b, c, d));
  assert.strictEqual(grown(a, d), join(a, '-', d, '-', a, '-', d));
};

const long = 'a text that is long enough to be cut from, and to be linked when something long comes behind it; '.repeat(9);
let buffer = ''; for (let i = 0; i < 300; i++) buffer += `${i},`;
const texts = ['', 'x', 'é', '→', '\u{1F600}', '\ud800', '\0', 'Item 7', long, long.slice(5, 300), buffer, buffer.slice(0, 200), long + buffer];
const others = [0, -0, 1, -17, 1.5, 1e21, NaN, -Infinity, 2 ** 31, true, false, null, undefined, 12345678901234567890n, [1, [2, 3]], { toString: () => 'own' }, new Date(NaN)];
for (let round = 0; round < 60; round++) {
  for (let i = 0; i < texts.length; i++) same(round, texts[i], texts[(i + round) % texts.length], texts[(i * round) % texts.length]);
}
for (let round = 0; round < 40; round++) {
  for (let i = 0; i < others.length; i++) same(others[i], texts[round % texts.length], others[(i + round) % others.length], texts[i % texts.length].slice(round));
}
for (let n = 0; n < 1200; n += 7) same('y'.repeat(n), n, 'z'.repeat(n >> 2), '');

// a short one is the same key as any other, and a long one can grow
const keys = {};
for (let i = 0; i < 5000; i++) keys[`${i & 7}:${i & 3}/${i & 1}`] = i;
assert.strictEqual(Object.keys(keys).length, 8);
assert.strictEqual(keys['5:1/1'], 4997);
let text = '';
for (let i = 0; i < 3000; i++) { const before = text; text = `${text}<${i}|${i + 1}>`; if (i % 500 === 0) assert(text.startsWith(before) && before.length < text.length); }
assert.strictEqual(text.length, 30783);

// what is done first
const log = [];
const note = (name, value = name) => ({ toString() { log.push(name); return value; }, valueOf() { throw new Error('not asked'); } });
const get = (name) => { log.push(`get ${name}`); return note(name); };
const order = () => `1${get('a')}2${get('b')}3${get('c')}4`;
for (let i = 0; i < 300; i++) { log.length = 0; assert.strictEqual(order(), '1a2b3c4'); assert.strictEqual(log.join(), 'get a,a,get b,b,get c,c'); }
const fails = (x) => { log.length = 0; return `<${get('a')}> and <${x}> and <${get('c')}>`; };
for (let i = 0; i < 300; i++) {
  assert.throws(() => fails(Symbol('s')), { name: 'TypeError', message: 'Cannot convert a Symbol value to a string' });
  assert.strictEqual(log.join(), 'get a,a');
  assert.throws(() => fails({ toString() { throw new RangeError('mine'); } }), { name: 'RangeError', message: 'mine' });
  assert.throws(() => fails(Object.create(null)), TypeError);
  assert.strictEqual(fails('x'), '<a> and <x> and <c>');
}
let seen;
const changes = (x) => `${seen = 1} is ${x()} is ${seen} is ${x()} is ${seen}`;
for (let i = 0; i < 300; i++) assert.strictEqual(changes(() => { seen += i; return 'x'; }), `1 is x is ${1 + i} is x is ${1 + 2 * i}`);

// left in the middle
function* gives(a) { return `<p>${yield a}, ${yield a + 1}, ${yield a + 2} and ${a}</p>`; }
for (let i = 0; i < 300; i++) {
  const g = gives(i);
  assert.strictEqual(g.next().value, i);
  assert.strictEqual(g.next('one').value, i + 1);
  assert.strictEqual(g.next(long).value, i + 2);
  assert.strictEqual(g.next(3).value, `<p>one, ${long}, 3 and ${i}</p>`);
}
(async () => {
  const waits = async (a) => `<p>${await a}, ${await long}, ${a} and ${await null}</p>`;
  for (let i = 0; i < 300; i++) assert.strictEqual(await waits(i), `<p>${i}, ${long}, ${i} and null</p>`);
  // (more parts than are put together at once)
  const many = new Function('a', `return \`${'${a}, '.repeat(40)}\``);
  for (let i = 0; i < 300; i++) assert.strictEqual(many(i), `${i}, `.repeat(40));
  const most = new Function('a', `return \`${'${a}, '.repeat(15)}\${a}\``);
  for (let i = 0; i < 300; i++) assert.strictEqual(most(i), `${i}, `.repeat(15) + i);
  // parts that stay while others are made
  const kept = [];
  for (let i = 0; i < 20000; i++) kept[i % 100] = `<b class="${i % 9}">${i}</b> <i>${i * 2}</i> ${i % 2 ? long : ''} ${i}`;
  for (let i = 19900; i < 20000; i++) assert.strictEqual(kept[i % 100], `<b class="${i % 9}">` + i + '</b> <i>' + i * 2 + '</i> ' + (i % 2 ? long : '') + ' ' + i);
})();
