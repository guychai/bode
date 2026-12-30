// What Buffer's own `fill` takes and refuses, in which order, and with which words.
const said = (f) => { try { return f().toString('latin1'); } catch (e) { return `${e.name} ${e.code} ${e.message}`; } };
const make = () => Buffer.from(new ArrayBuffer(40), 8, 8).fill('abcdefgh');
const places = [undefined, 0, 2, 1.5, NaN, -3, 8, 9, 2 ** 32, null, '2'];
for (const v of [128, 'xy', '', true, 1n, Buffer.from('uv')]) for (const at of places) {
  console.log(typeof v, String(at), '|', said(() => make().fill(v, at)), '|', said(() => make().fill(v, 1, at)), '|', said(() => make().fill(v, at, 'latin1')));
}
