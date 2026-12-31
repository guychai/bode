// How much a program may have an addon for V8's C++ API do: very many handles in one scope, and calls within calls with very many arguments.
const { call, many } = require('./build/binding.node');
console.log('handles:', many(40e6));
for (const count of [0, 100, 50000]) {
  const args = new Array(count).fill(1);
  const again = () => call(again, ...args);
  try { again(); console.log('no error'); } catch (e) { console.log(count, 'arguments:', e.name, e.message); }
}
console.log('after that:', call(() => 5, 1, 2, 3));
