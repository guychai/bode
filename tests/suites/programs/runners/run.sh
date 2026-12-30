# What developers run all day: TypeScript in all its ways, bundlers, watchers, tasks.
export B=$PWD/node_modules AT=$PWD DO_NOT_TRACK=1 TURBO_TELEMETRY_DISABLED=1 NX_DAEMON=false
bin() { node -e "const p=require('path'),d=p.join('$B','$1'),b=JSON.parse(require('fs').readFileSync(d+'/package.json')).bin;console.log(p.join(d,typeof b==='string'?b:b['$2']??Object.values(b)[0]))"; }
run() { local name=$1 tool=$2; shift 2; t "$name" node "$(bin "${tool%:*}" "${tool##*:}")" "$@"; }
typescript() {
  run tsc typescript:tsc && t tsc-run node /tmp/tsc/main.js fail; run tsc-build typescript:tsc -b --verbose --dry
  run ts-node ts-node:ts-node src/main.ts a fail; run ts-node-swc ts-node:ts-node --swc src/main.ts fail; run ts-node-eval ts-node:ts-node -p '((a: number) => a + 1)(2)'
  run tsx tsx:tsx src/main.ts a fail; t tsx-import node --import tsx src/main.ts b fail; t tsx-require node -r tsx/cjs src/main.ts c; run tsx-eval tsx:tsx -e 'enum A { B }; console.log(A[0])'
  t swc-node env SWC_NODE_PROJECT=tsconfig.json node -r @swc-node/register src/main.ts fail; t esbuild-register node -r esbuild-register src/main.ts fail; run jiti jiti:jiti src/main.ts
  t node-strip node src/lib.ts; t node-strip-types node strip/main.mts; t node-strip-enum node strip/enum.ts; t babel-node node $B/@babel/node/bin/babel-node.js --presets @babel/preset-env -e 'const f = async () => 1; f().then(console.log)'
}
bundlers() {
  t esbuild node $B/esbuild/bin/esbuild src/main.ts --bundle --platform=node --outfile=/tmp/esbuild.js --sourcemap && t esbuild-run node /tmp/esbuild.js
  t esbuild-api node -e 'const e=require("esbuild");(async()=>{const c=await e.context({entryPoints:["src/main.ts"],bundle:true,platform:"node",write:false,plugins:[{name:"p",setup(b){b.onLoad({filter:/lib/},()=>({contents:"export const Level=[,,`L`],Shapes={sides(){}},Thing=class{hello(){}},fail=1",loader:"js"}))}}]});console.log((await c.rebuild()).outputFiles[0].text);await c.dispose();console.log(e.transformSync("let a:number=1",{loader:"ts"}).code);await e.build({stdin:{contents:"let let"},logLevel:"silent"}).catch(x=>console.log(x.message))})()'
  SORTED=1 run tsup tsup:tsup src/main.ts src/lib.ts --format cjs,esm --dts --out-dir /tmp/tsup; t tsup-out bash -c 'cd /tmp/tsup && wc -c *'; SORTED=1 run tsdown tsdown:tsdown src/lib.ts --format cjs,esm --out-dir /tmp/tsdown
  run webpack webpack-cli:webpack-cli; t webpack-run node /tmp/webpack/main.js; run swc-cli @swc/cli:swc src -d /tmp/swc; run babel @babel/cli:babel --presets @babel/preset-env server.js
  LIMIT=100 run parcel parcel:parcel build src/main.ts --no-cache --dist-dir /tmp/parcel; run rollup rollup:rollup server.js -f cjs
}
watched() { # NAME COMMAND...: starts it, changes the file, and ends it with ctrl-c
  local name=$1 out=/tmp/$1.txt; shift; echo "== $name"; setsid "$@" > $out 2>&1 & local pid=$!
  local n; wait_for() { for n in $(seq 100); do [ "$(grep -c "$1" $out)" -ge "$2" ] && return; sleep 0.1; done; echo "never: $1"; }
  wait_for 'started one' 1; echo 'module.exports = "two";' > /tmp/watched/version.js; wait_for 'started two' 1; kill -INT -$pid; wait $pid; echo "ended with $?"; cat $out; echo 'module.exports = "one";' > /tmp/watched/version.js; sleep 0.3; }
watchers() {
  mkdir -p /tmp/watched; echo 'module.exports = "one";' > /tmp/watched/version.js; sleep 0.3
  watched nodemon node "$(bin nodemon)" --watch /tmp/watched server.js; watched tsx-watch node "$(bin tsx)" watch --clear-screen=false --include '/tmp/watched/*' server.js; watched node-watch node --watch-path=/tmp/watched server.js; watched node-watch-plain node --watch --watch-preserve-output server.js
  export PM2_HOME=/tmp/pm2 PM="node $B/pm2/bin/pm2 -s"
  t pm2-start $PM start server.js --name one; t pm2-cluster $PM start server.js -i 2 --name two; sleep 1; t pm2-list bash -c "node $B/pm2/bin/pm2 jlist | tail -1 | node -p 'JSON.parse(require(\"fs\").readFileSync(0)).map(p=>[p.name,p.pm2_env.status,p.pm2_env.exec_mode].join())'"
  t pm2-reload $PM reload two; t pm2-stop $PM stop one; t pm2-logs bash -c 'sort $PM2_HOME/logs/one-out.log $PM2_HOME/logs/two-out*.log'; t pm2-kill $PM kill
}
tasks() {
  run concurrently concurrently:concurrently -s first 'echo a' 'sleep 0.3; echo b; exit 2'; run cross-env cross-env:cross-env X=1 node -p process.env.X; run dotenv dotenv-cli:dotenv -v X=2 -- node -p process.env.X; run zx zx:zx z.mjs
  run gulp gulp:gulp; run gulp-bad gulp:gulp bad; run grunt grunt-cli:grunt; run grunt-bad grunt-cli:grunt bad; run rimraf rimraf:rimraf -v /tmp/gulp
  mkdir -p /tmp/mono/packages/{a,b}; cd /tmp/mono; ln -s $B node_modules; git init -q -b main .; git config user.name x; git config user.email x@example.com
  echo '{"name":"mono","version":"1.0.0","private":true,"packageManager":"npm@12.2.3","workspaces":["packages/*"],"scripts":{"one":"echo 1","two":"echo 2","all":"run-s one two","both":"run-p -l one two"}}' > package.json
  echo '{"name":"a","version":"1.0.0","dependencies":{"b":"1.0.0"},"scripts":{"build":"echo built a > out.txt; echo a"}}' > packages/a/package.json; echo '{"name":"b","version":"1.0.0","scripts":{"build":"echo built b > out.txt; echo b"}}' > packages/b/package.json
  echo '{"tasks":{"build":{"dependsOn":["^build"],"outputs":["out.txt"]}}}' > turbo.json; echo '{"version":"1.0.0","packages":["packages/*"]}' > lerna.json; printf 'node_modules\n.turbo\nout.txt\n.nx\n' > .gitignore; echo '{"lockfileVersion":3,"name":"mono","packages":{}}' > package-lock.json; git add -A; git commit -qm x
  export PATH=$PATH:$B/.bin
  run run-s npm-run-all2:run-s -s one two; SORTED=1 run run-p npm-run-all2:run-p -s one two; run turbo turbo:turbo run build --ui=stream; run turbo-again turbo:turbo run build --ui=stream; run lerna lerna:lerna run build --stream; run lerna-ls lerna:lerna ls --all --json; run nx nx:nx show projects
  run husky husky; echo '{"*.js":["prettier --write"]}' > .lintstagedrc.json; echo 'let   a=1' > x.js; git add x.js; run lint-staged lint-staged; t lint-staged-file cat x.js; cd $AT
}
linters() {
  run eslint eslint:eslint src; run prettier prettier:prettier --check src; run oxlint oxlint:oxlint src; t biome node $B/@biomejs/biome/bin/biome lint src; run madge madge:madge --extensions ts --json src; run knip knip:knip; run typedoc typedoc:typedoc --out /tmp/typedoc src/lib.ts; run jsdoc jsdoc:jsdoc -X server.js
}
get() { node -e 'require("http").get(process.argv[1],{headers:{range:process.argv[2]??""}},(r)=>{console.log(r.statusCode,r.headers["content-type"],r.headers["content-range"]);r.pipe(process.stdout)}).on("error",(e)=>console.log(e.code))' "$@"; }; export -f get
served() { local name=$1 port=$2 url=http://127.0.0.1:$2/; local file=$3; shift 3; serve "$@"; ready $port; t $name bash -c "get $url$file"; t $name-range bash -c "get $url$file bytes=0-4"; t $name-none bash -c "get ${url}nope"; stop; }
servers() {
  served http-server 5101 Gruntfile.js node "$(bin http-server)" -p 5101 .; served serve 5102 Gruntfile.js node "$(bin serve)" -l 5102 .; served live-server 5103 Gruntfile.js node "$(bin live-server)" --port=5103 --no-browser .
  echo '{"posts":[{"id":"1","t":"x"}]}' > /tmp/db.json; served json-server 5104 posts node "$(bin json-server json-server)" --port 5104 /tmp/db.json; served vite-preview 5105 src/lib.ts node "$(bin vite)" --port 5105 --host 127.0.0.1
  serve node "$(bin http-server)" -p 5106 .; run wait-on wait-on:wait-on http-get://127.0.0.1:5106/ -t 9000; stop
}
parts typescript bundlers watchers tasks linters servers
