# Libraries for databases, and the tools that come with them.
some() { local n; for n in $(node uses.cjs --list | sed -n "$1"); do t "$n" node uses.cjs "$n"; done; }
one() { some '1~3p'; }; two() { some '2~3p'; }; three() { some '3~3p'; }
tools() { t drizzle-kit node node_modules/drizzle-kit/bin.cjs generate --dialect sqlite --schema drizzle/schema.ts --out /tmp/drizzle --name first; t drizzle-sql cat /tmp/drizzle/0000_first.sql
  export PRISMA_HIDE_UPDATE_MESSAGE=1 CHECKPOINT_DISABLE=1; t prisma-version node node_modules/prisma/build/index.js version; t prisma-validate node node_modules/prisma/build/index.js validate; t prisma-format node node_modules/prisma/build/index.js format --check; t prisma-generate node node_modules/prisma/build/index.js generate --no-hints; t prisma-out bash -c 'cd /tmp/prisma-client && find . -type f | sort | xargs wc -c'; }
parts one two three tools
