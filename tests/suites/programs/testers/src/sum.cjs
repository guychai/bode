exports.sum = (a, b) => {
  if (typeof a !== 'number') throw new TypeError(`no number: ${a}`);
  return b === undefined ? a : a + b;
};
exports.never = () => { return 'never called'; };
