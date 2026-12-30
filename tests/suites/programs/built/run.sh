# Addons from their sources, with node-gyp and cmake-js run by the program under test, and then used.
# (there is cmake on GitHub's machines)
PATH=$PATH:/usr/local/bin
GYP="node $PWD/node_modules/node-gyp/bin/node-gyp.js"
build() { local n=$1; [ -f "node_modules/$n/binding.gyp" ] || { echo "== build $n"; echo 'nothing to build'; return; }; echo "== build $n"; (cd "node_modules/$n" && timeout 900 $GYP rebuild --nodedir=/opt/node > "/tmp/build-${n//\//+}.txt" 2>&1; echo "ended with $?"; grep -E 'gyp ERR! (stack|not ok)|: (fatal )?error' "/tmp/build-${n//\//+}.txt" | head -5); }
use() { t "$1" node uses.cjs "$1"; }
both() { local n; for n in "$@"; do [ "$n" = cmake ] || build "$n"; use "$n"; done; }
cmakes() { LIMIT=200 t build-cmake bash -c 'cd cmake && node ../node_modules/cmake-js/bin/cmake-js build > /tmp/cmake.txt 2>&1; code=$?; [ $code = 0 ] || tail -20 /tmp/cmake.txt; exit $code'; use cmake; }
a() { cmakes; both cpu-features ssh2 farmhash microtime deasync sleep; }
b() { both node-pty raw-socket bigint-buffer keccak diskusage hnswlib-node xxhash-addon; }
c() { both secp256k1 lzma-native isolated-vm; }
sqlites() { both sqlite3; }; regexps() { both re2; }
parts "${@:-a}" $([ $# = 0 ] && echo b c)
