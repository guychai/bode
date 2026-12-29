// What the reporters here share: a line for each test as soon as it ends, so that a run that crashes tells which tests it still did.
'use strict';
const fs = require('node:fs');
const file = process.env.SUITE_RESULTS;
// (without new syntax: Babel 6 compiles it for some)
module.exports = (names, state, error) => {
  const text = error === undefined || error === null ? undefined : String(error.stack || error.message || error).slice(0, 3000);
  fs.appendFileSync(file, `${JSON.stringify([names.join(' > ').replace(/\s+/g, ' ').trim(), state, text])}\n`);
};
