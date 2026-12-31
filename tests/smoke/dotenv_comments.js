'use strict';
// Where a `#` begins a comment in a .env file and where a name: with spaces before it, that depends on the line above. Node prints the same.
const { parseEnv } = require('util');

const above = ['', 'E=t\n', 'E="t"\n', "E='a\nb'\n", 'E=`t` # c\n', 'E="t"  \n\n', 'E=\n', 'E=""\r\n', 'E="open\n', '# c\n', 'no name\n', '=1\n', '\n\n', 'export E="t"\n'];
for (const line of [' #a=g', '\t# b = c', ' # no name\nq=1', '#a=g', '  a=g', ' = #x\nq=1']) {
  for (const before of above) console.log(JSON.stringify(before + line), JSON.stringify(parseEnv(before + line)));
}
// names that objects have anyway
{
  const file = require('path').join(require('os').tmpdir(), `names-${process.pid}.env`);
  require('fs').writeFileSync(file, 'constructor=a\n__proto__=b\ntoString=c\nhasOwnProperty=d\n');
  process.loadEnvFile(file);
  require('fs').unlinkSync(file);
  console.log(Object.entries(process.env).filter(([k]) => ['constructor', '__proto__', 'toString', 'hasOwnProperty'].includes(k)));
}
