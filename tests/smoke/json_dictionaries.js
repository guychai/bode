// JSON.stringify of objects with many different names, as dictionaries are: each kind of property among 300 plain ones, at the start, in the middle and at the end.
const assert = require('assert');

const plain = [0, 7, 1e9, 999999999, -1, 0.5, 1e21, NaN, -Infinity, '', 'text', 'a "quote" \\ and\nmore', 'longer than sixteen units, "with" one', '\ud800', '\ud83d\ude00', '\ue000\uffff', true, false, null];
const odd = {
  undefined: (o) => { o.odd = undefined; },
  function: (o) => { o.odd = () => 1; },
  symbol: (o) => { o.odd = Symbol('s'); },
  'symbol as name': (o) => { o[Symbol('s')] = 1; },
  hidden: (o) => { Object.defineProperty(o, 'odd', { value: 1, configurable: true }); },
  'hidden function': (o) => { Object.defineProperty(o, 'odd', { value() {}, configurable: true }); },
  accessor: (o) => { Object.defineProperty(o, 'odd', { get() { return this.k0 === 0 ? 'got' : 'wrong'; }, enumerable: true, configurable: true }); },
  'hidden accessor': (o) => { Object.defineProperty(o, 'odd', { get() { throw new Error('not to be asked'); }, configurable: true }); },
  'name with a quote': (o) => { o['o"d\\d\n'] = 1; },
  'long name': (o) => { o['a name of more than sixteen units, "with" \u2028 one'] = 1; },
  'half a pair': (o) => { o['\udc00x'] = 1; },
  index: (o) => { o[5] = 'five'; },
  object: (o) => { o.odd = { a: 1, b: [1, 'x', undefined, () => 1], c: {} }; },
  date: (o) => { o.odd = new Date(0); },
};
const text = { undefined: '', function: '', symbol: '', 'symbol as name': '', hidden: '', 'hidden function': '', accessor: '"odd":"got"', 'hidden accessor': '', 'name with a quote': '"o\\"d\\\\d\\n":1',
  'long name': '"a name of more than sixteen units, \\"with\\" \u2028 one":1', 'half a pair': '"\\udc00x":1', index: '"5":"five"', object: '"odd":{"a":1,"b":[1,"x",null,null],"c":{}}', date: '"odd":"1970-01-01T00:00:00.000Z"' };
const quoted = ['0', '7', '1000000000', '999999999', '-1', '0.5', '1e+21', 'null', 'null', '""', '"text"', '"a \\"quote\\" \\\\ and\\nmore"', '"longer than sixteen units, \\"with\\" one"', '"\\ud800"', '"\ud83d\ude00"', '"\ue000\uffff"',
  'true', 'false', 'null'];

for (const size of [3, 300]) {
  for (const kind in odd) {
    for (const at of [0, size >> 1, size]) {
      // (made with a name that goes again, so that it is a dictionary also when it is small)
      const o = { gone: 1 }, parts = [];
      delete o.gone;
      for (let i = 0; i <= size; i++) {
        if (i === at) { odd[kind](o); if (text[kind]) parts.push(text[kind]); }
        if (i < size) { o['k' + i] = plain[i % plain.length]; parts.push(`"k${i}":${quoted[i % plain.length]}`); }
      }
      if (kind === 'index') { parts.splice(at, 1); parts.unshift(text.index); }
      assert.strictEqual(JSON.stringify(o), `{${parts.join(',')}}`, `${kind} at ${at} of ${size}`);
      assert.strictEqual(JSON.stringify([o, o]), `[{${parts.join(',')}},{${parts.join(',')}}]`);
      if (kind !== 'object') assert.strictEqual(JSON.stringify(o, null, 1), `{\n ${parts.join(',\n ').replace(/^( ?"(?:[^"\\]|\\.)*"):/gm, '$1: ')}\n}`);
      o.toJSON = () => 'mine';
      assert.strictEqual(JSON.stringify({ o }), '{"o":"mine"}');
      o.toJSON = 5;
      parts.push('"toJSON":5');
      assert.strictEqual(JSON.stringify(o), `{${parts.join(',')}}`);
      delete o.toJSON;
      o.self = o;
      assert.throws(() => JSON.stringify(o), TypeError);
    }
  }
}
