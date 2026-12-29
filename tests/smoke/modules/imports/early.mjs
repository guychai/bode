// Asks for its own names before they have a value, by its namespace.
import * as own from './early.mjs';
const get = (f) => { try { return f(); } catch (e) { return e.name; } };
const add = (a, b, c) => c;
export function ask() { return ['a', get(() => add('x', 'y', own.soon)), 'a', get(() => add(own.ask, 'y', own.change))]; }
export const seen = [];
for (let i = 0; i < 3000; i++) seen.splice(0, 4, ...ask());
export const soon = 1;
export let change = 1;
change++;
