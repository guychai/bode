const dep = require('./dep.cjs'), { join } = require('path');
const hidden = { times: 2 };
let secret = (x) => x * hidden.times;
exports.size = (f) => secret(dep.read(join(__dirname, f)));
exports.dep = dep;
