# Code generators, parsers with large tables, clients of databases, what patches require, and addons.
some() { local n; for n in $(node uses.cjs --list | sed -n "$1"); do t "$n" node uses.cjs "$n"; done; }
one() { some '1~4p'; }; two() { some '2~4p'; }; three() { some '3~4p'; }; four() { some '4~4p'
  t esmock node --test --test-reporter=tap patched/esmock.test.mjs
  t sucrase-r node -r sucrase/register -p 'new (require("./patched/typed.ts").default)(3).at'
  t dd-trace node patched/traced.cjs
  t pbjs node node_modules/protobufjs-cli/bin/pbjs --version; t peggy-cli bash -c 'echo "s = \"a\"+" | node node_modules/peggy/bin/peggy.js --test aaa'; }
parts one two three four
