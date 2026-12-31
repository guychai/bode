'use strict';
// What the applications show: the same in each of them, and in each run.
const words = 'amber basalt cedar delta ember fjord grove harbor indigo juniper kelp lagoon maple nectar onyx pebble quartz ridge slate tundra'.split(' ');
exports.products = Array.from({ length: 200 }, (_, i) => ({
  id: i + 1, name: `${words[i % 20]} ${words[i * 7 % 20]}`, price: 5 + i * 37 % 400 / 4, stock: i * 13 % 50, tags: [words[i * 3 % 20], words[i * 11 % 20]],
  text: `${words[i * 5 % 20]} & ${words[i * 3 % 20]} <${words[i % 20]}>, `.repeat(4), author: { id: i % 9 + 1, name: words[i % 9], mail: `${words[i % 9]}@example.com` },
}));
exports.find = (id) => exports.products[Number(id) - 1];
/** Prints the port, for who started it. */
exports.listen = (server) => server.listen(0, '127.0.0.1', () => console.log(server.address().port));
