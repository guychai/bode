class Box<T extends number = number> { value: T; constructor(value: T) { this.value = value; } }
function half(this: void, n: number, by?: number): number {
  if (typeof n !== 'number') throw new TypeError(`no number: ${n satisfies unknown}`);
  return n / (by ?? 2);
}
module.exports = { half, Box };
