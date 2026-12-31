'use strict';
// The properties of an error of writeSync come in another order than those of the other functions, which shows where it is printed.
const fs = require('fs'), assert = require('assert'), util = require('util');
const fd = fs.openSync('/dev/null', 'r');
const keys = (f) => { try { f(); } catch (e) { assert.strictEqual(e.code, 'EBADF'); return Object.keys(e).join(); } };
assert.strictEqual(keys(() => fs.writeSync(fd, 'a')), 'errno,syscall,code');
assert.strictEqual(keys(() => fs.writeSync(fd, Buffer.from('a'))), 'errno,syscall,code');
assert.strictEqual(keys(() => fs.writeFileSync(fd, Buffer.from('a'))), 'errno,syscall,code');
assert.strictEqual(keys(() => fs.writeFileSync(fd, 'a')), 'errno,code,syscall');
assert.strictEqual(keys(() => fs.writevSync(fd, [Buffer.from('a')])), 'errno,code,syscall');
try { fs.writeSync(fd, 'a'); } catch (e) { assert.match(util.inspect(e), /errno: -9,\s+syscall: 'write',\s+code: 'EBADF'/); }
fs.write(fd, 'a', (e) => { assert.strictEqual(Object.keys(e).join(), 'errno,code,syscall'); console.log('ok'); });
