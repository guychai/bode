const fs = require('fs');
let calls = 0;
exports.read = (f) => { calls++; return fs.readFileSync(f, 'utf8').length; };
exports.calls = () => calls;
