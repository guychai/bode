// Functions, classes and variables that look as if they kept their value, and what gives them another one.
export function nested() { return 'a'; }
export let byPattern = 'a', byRest = 'a', byFor = 'a', byIn = 'a', byCount = 0, byLogic = 'a', byDefault = 'a', byParen = 'a';
export class ByClass { static name2 = 'a'; }
export default function named() { return 'a'; }
let hidden = 'a';
export { hidden as shown };
export var again = 'a';
export function move() {
  const deep = () => { (() => { nested = () => 'b'; })(); };
  deep();
  [byPattern] = ['b'];
  ({ a: byDefault = 'b', ...byRest } = { r: 1 });
  for (byFor of ['b']);
  for (byIn in { b: 1 });
  byCount++;
  byLogic &&= 'b';
  (byParen) = 'b';
  ByClass = class { static name2 = 'b'; };
  named = () => 'b';
  hidden = 'b';
}
export const all = () => [nested(), byPattern, typeof byRest, byFor, byIn, byCount, byLogic, byDefault, byParen, ByClass.name2, named(), hidden, again].join();
for (var again of ['x', 'y']);
