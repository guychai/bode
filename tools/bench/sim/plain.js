const http = require('node:http'); const s = http.createServer((q, r) => r.end('hello world')); s.listen(0, '127.0.0.1', () => console.log(s.address().port));
