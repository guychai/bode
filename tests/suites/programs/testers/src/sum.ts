export enum Kind { A, B = 'b' }
export const sum = (a: number, b?: number): number => {
  if (typeof a !== 'number') throw new TypeError(`no number: ${a}`);
  return b === undefined ? a : a + b;
};
export const load = async () => (await import('./sum.cjs')).default.sum(1, 2);
