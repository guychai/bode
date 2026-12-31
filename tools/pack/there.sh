# What tools/packtest.sh runs in each container, with the folder of bode and with Node's: /it.tar.gz is the tarball, /tests this repository's tests. No network, and no other `node`.
# What `t` prints has to be the same for both; what only bode says goes to /tmp/own through `own`.
export HOME=/tmp/home NO_COLOR=1 CI=1
command -v node && { echo "FAIL: there is a node already"; exit 1; }
[ ! -f /opt/rh/gcc-toolset-13/enable ] || . /opt/rh/gcc-toolset-13/enable
mkdir -p ~/it ~/w && tar -xzf /it.tar.gz -C ~/it --strip-components=1 --no-same-owner || exit 1
export PATH="$HOME/it/bin:$PATH"
own() { [ "$WHO" != bode ] || { echo "== $1"; shift; "$@" 2>&1; echo "ended with $?"; } >> /tmp/own; }
t() { echo "== $1"; shift; timeout -k 5 300 "$@" 2>&1; echo "ended with $?"; }
# Node has no headers beside it that it would look at
[ "$WHO" = bode ] || export npm_config_nodedir="$HOME/it"

own bode-version bode -p '`bode ${process.versions.bode} is Node ${process.version}`'
own where node -p '[process.execPath, process.config.variables.node_prefix, process.release.name].join(" ")'
own moved sh -c 'cp -r ~/it /tmp/elsewhere && /tmp/elsewhere/bin/bode -p process.config.variables.node_prefix; rm -rf /tmp/elsewhere'

t versions node -v
t npm-version npm -v
t npx-version npx -v
t no-corepack sh -c 'command -v corepack'
t prefix npm prefix -g
t root npm root -g

node /tests/suites/programs/managers/registry.cjs > /tmp/registry.txt 2>&1 &
registry=$!
printf 'registry=http://127.0.0.1:4873/\naudit=false\nfund=false\nupdate-notifier=false\nprogress=false\n' > ~/.npmrc
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do node -e 'fetch("http://127.0.0.1:4873/left").catch(() => process.exit(1))' && break; sleep 1; done

cd ~/w || exit
echo '{"name":"app","version":"1.0.0","scripts":{"pretest":"echo before","test":"node -p process.env.npm_lifecycle_event","hi":"right from-script","which":"node -p process.execPath"},"dependencies":{"right":"1","scripts":"1"}}' > package.json
t install npm install --foreground-scripts
t installed sh -c 'find . -type f -o -type l | sort'
t lock cat package-lock.json
t test npm test
t run npm run hi
t run-which npm run which
t npx npx right 1 'two words'
t npx-fetch npx --yes create-thing a
t ci npm ci
t ls npm ls --all
t exec npm exec -c 'right z'

# an addon that is compiled when it is installed
t native npm install native
t native-use node -p 'require("native")'
t native-rebuild npm rebuild native

# with -g into the folder itself
t global npm install -g right
t global-where sh -c 'command -v right; readlink ~/it/bin/right; ls ~/it/bin | grep -vx bode'
t global-run right globally
t global-native npm install -g native
t global-native-use node -p 'require(require("child_process").execSync("npm root -g").toString().trim() + "/native")'
t global-ls npm ls -g
t global-uninstall npm uninstall -g right native
t global-after sh -c 'command -v right; ls ~/it/lib/node_modules'

# with node-gyp by hand, in C++ and against the headers of V8, Node and libuv
mkdir -p ~/w/cpp && cd ~/w/cpp || exit
cat > binding.gyp <<'EOF'
{ "targets": [{ "target_name": "cpp", "sources": ["cpp.cc"] }] }
EOF
cat > cpp.cc <<'EOF'
#include <node.h>
#include <node_buffer.h>
#include <uv.h>
#include <zlib.h>
#include <string>
static void Join(const v8::FunctionCallbackInfo<v8::Value>& a) {
  v8::Isolate* i = a.GetIsolate();
  std::string s = *v8::String::Utf8Value(i, a[0]);
  s += " " + std::to_string(node::Buffer::Length(a[1])) + " " + uv_err_name(UV_ENOENT) + " " + ZLIB_VERSION + " " + NODE_VERSION;
  a.GetReturnValue().Set(v8::String::NewFromUtf8(i, s.c_str()).ToLocalChecked());
}
NODE_MODULE_INIT() { NODE_SET_METHOD(exports, "join", Join); }
EOF
GYP="$HOME/it/lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js"
quiet() { "$@" > /tmp/quiet 2>&1 || { c=$?; cat /tmp/quiet; return $c; }; }
gyp() { quiet node "$GYP" rebuild "--nodedir=$HOME/it"; }
echo "== gyp"; gyp; echo "ended with $?"
t gyp-use node -p 'require("./build/Release/cpp.node").join("joined", Buffer.alloc(5))'
if [ "$WHO" = bode ]; then
  by_itself() { rm -rf build; quiet env -u npm_config_nodedir node "$GYP" rebuild; }
  own gyp-by-itself by_itself
  own gyp-by-itself-use node -p 'require("./build/Release/cpp.node").join("again", Buffer.alloc(1))'
  # what needs OpenSSL is not compiled
  openssl() { sed -i '1i #include <openssl/evp.h>' cpp.cc; node "$GYP" rebuild > /tmp/quiet 2>&1; c=$?; grep -o 'fatal error: openssl.*' /tmp/quiet; return $c; }
  own openssl openssl
fi
kill $registry
