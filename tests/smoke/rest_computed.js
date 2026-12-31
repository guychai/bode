// The rest of a pattern with a key that is computed and changes: where the key is when it is compared differs from place to place.
'use strict';
const S = Symbol('S'), Z = Symbol('Z');
const names = (o) => Reflect.ownKeys(o).map(String).join('+') || '-';
const make = (body) => new Function('objects', 'keys', 'out', body);
const bodies = {
  inline: 'for (let j = 0; j < keys.length; j++) { const k = keys[j]; const { [k]: _, ...rest } = objects[0]; out.push(rest); }',
  twice: 'for (let j = 0; j < keys.length; j++) { const k = keys[j]; const { zz, [k]: _, ...rest } = objects[0]; out.push(rest); }',
  three: 'for (let j = 0; j < keys.length; j++) { const { [keys[j]]: a, x, [keys[keys.length - 1 - j]]: b, ...rest } = objects[0]; out.push(rest); }',
  called: 'const f = (o, k) => { const { [k]: _, ...rest } = o; return rest; }; for (let j = 0; j < keys.length; j++) out.push(f(objects[0], keys[j]));',
  alone: 'const f = (o, k) => { const { [k]: _, ...rest } = o; return rest; }; for (let j = 0; j < keys.length; j++) out.push(Reflect.apply(f, null, [objects[0], keys[j]]));',
  shapes: 'for (let j = 0; j < keys.length; j++) { const { [keys[j]]: _, ...rest } = objects[j % objects.length]; out.push(rest); }',
  typed: "for (let j = 0; j < keys.length; j++) { const k = keys[j]; if (typeof k !== 'string') { out.push({}); continue; } const { [k]: _, ...rest } = objects[0]; out.push(rest); }",
  made: 'for (let j = 0; j < keys.length; j++) { const k = keys[j]; const { [k]: _, ...rest } = { a: j, b: 2 }; out.push(rest); }',
  parameter: 'const f = ({ k, [k]: _, ...rest }) => rest; for (let j = 0; j < keys.length; j++) out.push(f({ k: keys[j], a: 1, b: j }));',
};
const objects = [[{ a: 1 }], [{ a: 1, b: 2 }], [{ [S]: 1, a: 2 }], [{ a: 1 }, { b: 1, a: 1 }, { [Z]: 3 }]];
const keys = [['a', 'b'], ['b', 'a', 'zz'], ['a', 'a', 'a', 'b', 'b', S], [S, 'a', Z, 'b']];
let wrong = 0, count = 0;
for (const [name, body] of Object.entries(bodies)) for (const os of objects) for (const ks of keys) for (const times of [3, 400]) {
  const f = make(body), list = Array.from({ length: times * ks.length }, (_, i) => ks[i % ks.length]), out = [];
  f(os, list, out);
  out.forEach((got, j) => {
    const k = list[j];
    let from = os[0], skip = [k];
    if (name === 'twice') skip = [k, 'zz'];
    if (name === 'three') skip = [k, 'x', list[list.length - 1 - j]];
    if (name === 'shapes') from = os[j % os.length];
    if (name === 'typed' && typeof k !== 'string') from = {};
    if (name === 'made' || name === 'parameter') from = { a: 1, b: 2 };
    const wanted = {};
    for (const key of Reflect.ownKeys(from)) if (!skip.includes(key)) wanted[key] = 1;
    count++;
    if (names(got) !== names(wanted) && wrong++ < 10) console.log(`${name} of ${os.map(names)} without ${String(k)}, ${j}: ${names(got)}, not ${names(wanted)}`);
  });
}
console.log(count, 'looked at,', wrong, 'wrong');
