#!/bin/sh
# Can one install what tools/pack.sh makes, and work with it? Twice the same bytes, and then in containers without Node, network and any other help than the folder in PATH: npm install
# with scripts, npm run, npx, installing with -g into the folder, and addons that are compiled; all of it once more with Node's own folder, whose output has to be the same.
# It needs docker, and the network for the containers, their compilers and Node.
#
#   tools/packtest.sh [IMAGE...]       (BIN=./bode; almalinux:8 has the oldest glibc that Node starts with)
cd "$(dirname "$0")/.." || exit
bin=$(realpath "${BIN:-bode}")
[ $# -gt 0 ] || set -- almalinux:8 ubuntu:26.04
bad=0
fail() { echo "FAIL: $1"; bad=1; }
work=$PWD/target/packtest
rm -rf "$work" && mkdir -p "$work/two/fetched" || exit
tools/pack.sh --bin "$bin" --out "$work/one" --name bode || exit
# (elsewhere, at another time, with another umask)
cp "$work/one/fetched"/* "$work/two/fetched/"
sleep 1
(umask 077; tools/pack.sh --bin "$bin" --out "$work/two" --name bode) > /dev/null || exit
for f in bode.tar.gz bode.tar.xz; do if cmp "$work/one/$f" "$work/two/$f"; then echo "ok   $f: the same bytes twice"; else fail "$f is not the same twice"; fi; done

# Node's own folder, of the same version, with the sum that is told beside it
version=$("$bin" -p process.version)
node=node-$version-linux-x64.tar.gz
curl -fsSL --retry 3 -o "$work/$node" "https://nodejs.org/dist/$version/$node" && curl -fsSL --retry 3 "https://nodejs.org/dist/$version/SHASUMS256.txt" | grep " $node\$" > "$work/sum" && (cd "$work" && sha256sum -c sum) || exit
# npm is the one that comes with it
mkdir -p "$work/node" && tar -xzf "$work/$node" -C "$work/node" --strip-components=1 || exit
of() { sed -n 's/^  "version": "\(.*\)",$/\1/p' "$1/lib/node_modules/npm/package.json"; }
[ "$(of "$work/one/bode")" = "$(of "$work/node")" ] || fail "npm is $(of "$work/one/bode"), Node comes with $(of "$work/node")"
for h in $(cd "$work/node/include/node" && find . -type f ! -path './openssl/*'); do cmp "$work/node/include/node/$h" "$work/one/bode/include/node/$h" || fail "another header: $h"; done

for image; do
  echo "== $image"
  tag=packtest-$(echo "$image" | tr -c 'a-z0-9\n' -)
  docker rm -f "$tag" > /dev/null 2>&1
  # the compilers, with the network, and what Node needs beyond the C and the C++ library
  docker run --name "$tag" "$image" sh -c '
    if command -v dnf; then dnf -qy install gcc-toolset-13-gcc-c++ make python3.12 libatomic findutils tar gzip procps-ng && ln -sf python3.12 /usr/bin/python3
    else apt-get -q update && apt-get -qy install g++ make python3 libatomic1 procps; fi' > "$work/prepare.txt" 2>&1 || { tail -20 "$work/prepare.txt"; fail "$image cannot be prepared"; continue; }
  docker commit "$tag" "$tag" > /dev/null && docker rm "$tag" > /dev/null
  for who in node bode; do (
    if [ $who = node ]; then tarball=$work/$node; else tarball=$work/one/bode.tar.gz; fi
    docker run --rm --network none --user 1000:1000 -e WHO=$who -v "$tarball:/it.tar.gz:ro" -v "$PWD/tests:/tests:ro" -v "$PWD/tools/pack/there.sh:/there.sh:ro" "$tag" sh -c 'sh /there.sh; echo "== the script ended with $?"; echo "== OWN"; cat /tmp/own 2> /dev/null' > "$work/$tag-$who.txt" 2>&1
    # (times, and npm's word about the option that tells Node's node-gyp where the headers are)
    sed '/^== OWN$/,$d' "$work/$tag-$who.txt" | sed -E 's/ in [0-9.]+m?s$/ in TIME/; /^npm warn Unknown env config "nodedir"/d' > "$work/$tag-$who.said" ) &
  done
  wait
  if cmp -s "$work/$tag-node.said" "$work/$tag-bode.said"; then echo "ok   $(grep -c '^== ' "$work/$tag-bode.said") things, the same as with Node"; else fail "$image: not the same as with Node"; diff "$work/$tag-node.said" "$work/$tag-bode.said" | head -60; fi
  # what both could get wrong together
  want() { grep -qF -- "$1" "$work/$tag-bode.txt" || { fail "$image: nowhere: $1"; }; }
  want 'right says left 1.1.0 [ '"'globally'"' ]'; want 'joined 5 ENOENT 1.'; want '/tmp/home/it/lib/node_modules'; grep -x 42 "$work/$tag-bode.txt" | wc -l | grep -qx 2 || fail "$image: the addon that npm compiles does not work both times"
  # what only bode has
  want "is Node $version"; want '/tmp/home/it/bin/node /tmp/home/it node'; want '/tmp/elsewhere'; want 'again 1 ENOENT'; want 'fatal error: openssl/evp.h: No such file or directory'
  [ $bad = 0 ] || sed '/^== OWN$/,$!d' "$work/$tag-bode.txt"
  # as root into /usr/local, as most containers have Node, and in the image as it comes
  docker run --rm --network none -v "$work/one/bode.tar.gz:/it.tar.gz:ro" "$image" sh -c 'tar -xzf /it.tar.gz -C /usr/local --strip-components=1 --no-same-owner && cd /tmp && node -p "process.execPath + process.config.variables.node_prefix" && npm root -g && printf "#!/usr/bin/env node\nconsole.log(7 * 6)\n" > x && chmod +x x && ./x' > "$work/root.txt" 2>&1
  if [ "$(cat "$work/root.txt")" = "$(printf '/usr/local/bin/node/usr/local\n/usr/local/lib/node_modules\n42')" ]; then echo "ok   in /usr/local"; else fail "$image: in /usr/local"; cat "$work/root.txt"; fi
  docker rmi "$tag" > /dev/null
done
exit $bad
