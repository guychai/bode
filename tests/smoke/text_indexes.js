// Elements asked for by the text of their number, which `for…in`, Object.keys and the traps of proxies give: with texts that are names, and with texts just made. text_indexes.txt is what
// Node 26 says. To see one of these ways: `node text_indexes.js WAY`; to make the file anew: `node text_indexes.js --all`.
const assert = require('node:assert'), fs = require('node:fs'), file = require('node:path').join(__dirname, 'text_indexes.txt');
const lines = [], only = process.argv[2] === '--all' ? undefined : process.argv[2];
const texts = ['0', '1', '7', '00', '01', '-1', '1.0', '1e1', ' 1', '', 'length', 'x', '12', '99999999', '100000000', '4294967294', '4294967295', '4294967296', '2', '3', '40'], half = (t) => [t.slice(0, t.length >> 1), t.slice(t.length >> 1)];
const parts = texts.map(half), show = (v) => { try { return typeof v === 'function' ? 'function' : JSON.stringify(v) ?? String(v); } catch (e) { return e.message; } };
const targets = {
  array: () => [5, 6, 7, 8], holes: () => [5, , 7, , 9], empty: () => [], frozen: () => Object.freeze([1, 2]), sealed: () => Object.seal([1, 2]), named: () => Object.assign([1, 2, 3], { x: 4 }), long: () => Array.from({ length: 50 }, (_, i) => i),
  object: () => ({ 0: 'a', 1: 'b', 12: 'c', x: 'd', '01': 'e' }), many: () => Object.fromEntries(Array.from({ length: 50 }, (_, i) => [i, i])), args: () => (function () { return arguments; })(1, 2), bytes: () => new Uint8Array([1, 2, 3]),
  above: () => Object.setPrototypeOf([1, , 3], { 1: 'under', 12: 'far', __proto__: Array.prototype }), text: () => 'words', getter: () => Object.defineProperty([1, 2], '1', { get() { return 'got'; }, set(v) { this.last = v; }, configurable: true }), fixedLength: () => Object.defineProperty([1, 2], 'length', { writable: false }),
};
for (const [name, make] of Object.entries(targets)) {
  const strict = name !== 'text';
  const ways = {
    get: (o, i) => o[texts[i]], getMade: (o, i) => o[parts[i][0] + parts[i][1]], has: (o, i) => (strict ? texts[i] in o : 0), hasMade: (o, i) => (strict ? parts[i][0] + parts[i][1] in o : 0), own: (o, i) => Object.hasOwn(o, parts[i][0] + parts[i][1]), ownName: (o, i) => Object.prototype.hasOwnProperty.call(o, texts[i]),
    set: (o, i) => { 'use strict'; o[texts[i]] = i; return [o[texts[i]], o.length]; }, setMade: (o, i) => { 'use strict'; o[parts[i][0] + parts[i][1]] = i; return [o[parts[i][0] + parts[i][1]], o.length]; }, reflect: (o, i) => (strict ? [Reflect.get(o, texts[i]), Reflect.set(o, parts[i][0] + parts[i][1], 3), Reflect.has(o, texts[i])] : 0),
  };
  for (const [way, f] of Object.entries(ways)) {
    if (only && only !== `${name}-${way}`) continue;
    const said = texts.map(() => '');
    for (let n = 0; n < 400; n++) {
      const i = n % texts.length; let r;
      try { r = show(f(make(), i)); } catch (e) { r = `${e.name} ${e.message}`; }
      if (n < texts.length) said[i] = r; else if (said[i] !== r) said[i] += ` then ${n} ${r}`;
    }
    lines.push(`${name}-${way}: ${said.map((s, i) => `${JSON.stringify(texts[i])}=${s}`).join(' ')}`);
  }
}
// going on with one array: elements added one after the other, taken away, and a prototype that gets some late
{ const list = []; let sum = 0; for (let i = 0; i < 500; i++) { list['' + i] = i; sum += list['' + (i >> 1)]; } for (const k in list) sum += list[k] + (k in list ? 1 : 0); for (const k of Object.keys(list)) if (k % 3 === 0) delete list[k]; let gone = 0; for (let i = 0; i < 500; i++) if (list['' + i] === undefined) gone++;
  Array.prototype[3] = 'late'; let late = 0; for (let i = 0; i < 500; i++) if (list['' + i] === 'late') late++; delete Array.prototype[3]; lines.push(`one: ${sum} ${gone} ${late} ${list.length}`); }

const text = `${lines.join('\n')}\n`;
if (only) process.stdout.write(text);
else if (process.argv[2] === '--all') fs.writeFileSync(process.env.OUT ?? file, text);
else { const want = fs.readFileSync(file, 'utf8').split('\n'); text.split('\n').forEach((l, i) => assert.strictEqual(l, want[i])); }
