// A handle of zlib that was closed does nothing to the streams of others, and one that is at work begins nothing else.
const zlib = require('zlib');
const other = zlib.createDeflate({ level: 0 }), handle = zlib.createDeflate({ level: 0 })._handle;
handle.close();
try { handle.params(9, 0); console.log('no error'); } catch (e) { console.log(e.message); }
let size = 0;
other.on('data', (d) => { size += d.length; }).on('end', () => console.log('stored as it is:', size > 1000)).end(Buffer.alloc(1000));

const stream = zlib.createDeflate(), input = Buffer.alloc(100000, 'x'), output = Buffer.alloc(1000);
stream._handle.write(zlib.constants.Z_FINISH, input, 0, input.length, output, 0, output.length);
stream._handle.cb = () => {}; stream._handle.buffer = input;
for (const f of ['write', 'writeSync']) try { stream._handle[f](zlib.constants.Z_FINISH, input, 0, input.length, output, 0, output.length); console.log('no error'); } catch (e) { console.log(e.message); }
