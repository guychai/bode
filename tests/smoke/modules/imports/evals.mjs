// Direct eval may assign to anything here.
export let one = 1;
export function two() { return 2; }
export const three = 3;
export const run = (text) => eval(text);
