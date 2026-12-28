'use strict';
// Compiles the functions of the library that every worker needs before the template of their engines is made (src/template.blood), so that no worker
// has to. The list is generated: tools/threads-trial/learn.mjs.
// BODE_TEMPLATE_WARM=none and =all are for comparison.
const names = [];
module.exports = () => {
  const how = process.env.BODE_TEMPLATE_WARM;
  if (how === 'none' || (how !== 'all' && names.length === 0)) return;
  sys.warmLibrary(how === 'all' ? [] : names.map((n) => Buffer.from(n)));
};
