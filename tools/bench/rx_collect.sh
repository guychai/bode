#!/bin/bash
# Records the regular expressions of real programs into the folder $1, one folder for each program: see rx_record.cjs. Installs packages; for GitHub's machines.
# $2 is the part to do, so that several machines can share the work: programs, tools, large or libraries.
set -u
part=$2
root=$PWD; out=$(mkdir -p "$1" && cd "$1" && pwd)
[ "$part" = libraries ] || node tools/packagetest.mjs --list > /dev/null
rec() { local name=$1; shift; mkdir -p "$out/$name"; echo "== $name"; NO_COLOR=1 CI=1 RX_OUT="$out/$name" NODE_OPTIONS="--require=$root/tools/bench/rx_record.cjs" timeout 600 "$@" > /dev/null 2> /tmp/err || tail -3 /tmp/err; }
if [ "$part" != libraries ]; then cd third_party/packages; fi
if [ "$part" = programs ]; then
for p in programs/{babel,eslint,express,fastify,jsdom,koa,misc,nest,react,trpc,ts,webpack}.*s programs/{css,hono,mcp,prettier,rollup,sdk,tools,vue}.mjs; do [ -f "$p" ] && rec "$(basename "${p%.*}")" node "$p"; done
fi
if [ "$part" = tools ]; then
rec jest node node_modules/jest/bin/jest.js --rootDir suites --testMatch '**/jest.test.cjs' -i --no-cache
rec vitest node node_modules/vitest/vitest.mjs run --root suites vitest.spec.mjs
rec vite node node_modules/vite/bin/vite.js build vite --outDir /tmp/vite --emptyOutDir
rec next node node_modules/next/dist/bin/next build next
fi
if [ "$part" = large ]; then
for n in eslint prettier babel tsc serve; do rec "large-$n" node "$root/tools/profile/large.mjs" "$n"; done
fi
[ "$part" = libraries ] || exit 0
lib=$(mktemp -d) && cd "$lib" && npm init -y > /dev/null
npm install --ignore-scripts --no-audit --no-fund --loglevel=error marked markdown-it prismjs highlight.js moo uglify-js terser path-to-regexp semver js-yaml postcss moment ua-parser-js validator sax handlebars ejs pug minimatch bootstrap typescript react rxjs
mkdir texts
cp node_modules/moment/moment.js texts/a.js; cp "$root/docs/ARCHITECTURE.md" texts/a.md; cp node_modules/bootstrap/dist/css/bootstrap.css texts/a.css; cp node_modules/typescript/package.json texts/a.json
node -e 'const fs=require("fs");const m=require("markdown-it")();fs.writeFileSync("texts/a.html","<!doctype html><html><body>"+m.render(fs.readFileSync("texts/a.md","utf8"))+"</body></html>")'
cat node_modules/rxjs/src/internal/*.ts > texts/a.ts
for n in marked markdown-it prismjs highlight.js moo uglify-js terser path-to-regexp semver js-yaml postcss moment ua-parser-js validator chalk sax handlebars ejs pug minimatch; do rec "lib-$n" node "$root/tools/bench/rx_libraries.cjs" "$n"; done
