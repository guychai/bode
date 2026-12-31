#!/bin/sh
# Does bode start and work on systems with an old C library? In containers of them: the smoke tests, native addons, and children with a folder of
# their own. It needs docker, and takes the containers from the network.
#
#   tools/oldtest.sh [IMAGE...]       (BIN=./bode; almalinux:8 has the oldest glibc that Node starts with, 2.28)
cd "$(dirname "$0")/.." || exit
bin=$(realpath "${BIN:-bode}")
[ $# -gt 0 ] || set -- almalinux:8 debian:10 almalinux:9 ubuntu:22.04 debian:12
newest=$(readelf -W -V "$bin" | grep -o 'GLIBC_[0-9.]*' | sort -uV | tail -1)
echo "the newest version that it asks for: $newest"
bad=0
[ "$(printf '%s\nGLIBC_2.28\n' "$newest" | sort -V | tail -1)" = GLIBC_2.28 ] || { echo "FAIL: newer than GLIBC_2.28"; bad=1; }
readelf -W -V "$bin" | grep -q GLIBC_ABI_DT_RELR && { echo "FAIL: relocations that only glibc 2.36 knows"; bad=1; }
# the addons in C, without a word about the version of the library: they find what is there, as those that were built on an old system
tests=$PWD/target/oldtest
mkdir -p "$tests"
# (gcc for arm64 takes atomics from a library of its own, which -nostdlib leaves out)
atomics=; [ "$(uname -m)" != aarch64 ] || atomics=-mno-outline-atomics
include=$(node -p 'path.join(process.execPath, "../../include/node")')
for source in tests/addons/*/*.c; do
  name=$(basename "$(dirname "$source")")
  ls "tests/addons/$name"/*.cc > /dev/null 2>&1 && continue
  mkdir -p "$tests/$name/build"
  cp "tests/addons/$name/test.js" "$tests/$name/"
  gcc -shared -fPIC -O1 -nostdlib $atomics "-I$include" "-DNODE_GYP_MODULE_NAME=$name" "$source" -o "$tests/$name/build/$(basename "$source" .c).node" || exit
done
for dir in "$tests"/*/; do (cd "$dir" && node $(sed -n '1s|^// Flags: ||p' test.js) test.js > wanted 2>&1); done

for image; do
  echo "== $image"
  docker run --rm -v "$PWD:/bode:ro" -v "$tests:/tests:ro" -v "$bin:/usr/local/bin/bode:ro" -w /bode --tmpfs /tmp:exec "$image" sh /bode/tools/glibc/there.sh 2>&1 || { echo "FAIL: $image"; bad=1; }
done
exit $bad
