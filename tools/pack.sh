#!/bin/sh
# Makes from a build what one can install: a folder laid out as Node's own for linux-x64, and the tarball of it. Nothing is published.
#
#   tools/pack.sh [--bin PATH] [--out DIR] [--name NAME] [--blood DIR]      target/pack/bode-vVERSION-linux-x64{/,.tar.gz,.tar.xz}
#
# --bin    the build (./bode)
# --blood  the folder of the Blood that built it, for its licenses (that of `blood` in PATH)
#
# bin/node is the program and bin/bode a link to it: programs look at the name of process.execPath, and `#!/usr/bin/env node` at PATH. The headers are Node's, without those
# of OpenSSL, as bode has none of its functions: an addon that needs them is not compiled, instead of failing when it is loaded. npm is the one that Node ships, unchanged
# from the registry. Both are fetched once, into target/pack/fetched, and have to have the sums below. The rest needs no network.
#
# The same build and the same commit give the same bytes, with the same tar, gzip and xz: names in order, no owners, all times that of the commit.
set -eu
cd "$(dirname "$0")/.."

# For a new version of Node: the sum from https://nodejs.org/dist/vVERSION/SHASUMS256.txt, `npm` of that version in https://nodejs.org/dist/index.json,
# and `dist.integrity` of that npm in the registry (npm view npm@VERSION dist.integrity).
NODE=26.15.1
NODE_SUM=b589750e35617c729deecfaf978f3b29148c835774eab0b6c5c8d2e6f102575d
NPM=11.21.3
NPM_SUM=5Cf+jE+XctbhH/zjOOqXC+ity7eec/Tkk4Ql38tf6w+1htp2wYPHmE4c1R1Es3DY227Ac14+SLrlYJwkBicbTg==

bin=./bode out=target/pack name= blood=
while [ $# -gt 0 ]; do
  case $1 in --bin) bin=$2 ;; --out) out=$2 ;; --name) name=$2 ;; --blood) blood=$2 ;; *) echo "tools/pack.sh: unknown option $1" >&2; exit 2 ;; esac
  shift 2
done
fail() { echo "tools/pack.sh: $1" >&2; exit 1; }
[ -x "$bin" ] || fail "no build at $bin (tools/build.sh)"
bin=$(realpath "$bin")
version=$(sed -n 's/^    version: "\(.*\)"$/\1/p' package.blood)
[ "$("$bin" -p 'process.versions.bode + " " + process.version')" = "$version v$NODE" ] || fail "$bin is $("$bin" -p 'process.versions.bode + " with Node " + process.version'), this is $version with Node v$NODE"
# (`blood` lies beside its licenses, or in the bin/ beside its versions, which mise.toml chooses from)
used=$(sed -n 's|^"github:anomalyco/blood" = "\(.*\)"|\1|p' mise.toml)
for at in "$blood" "$(dirname "$(realpath "$(command -v blood || echo /nothing/blood)")")" ; do
  for dir in "$at" "$at/.." "$at/../toolchains/v$used"; do if [ -n "$at" ] && [ -f "$dir/THIRD-PARTY-NOTICES.md" ] && [ -f "$dir/UNICODE-LICENSE.txt" ]; then blood=$dir; break 2; fi; done
done
[ -f "$blood/THIRD-PARTY-NOTICES.md" ] || fail "no licenses of Blood found: its library is part of bode (--blood DIR)"
name=${name:-bode-v$version-linux-x64}
time=${SOURCE_DATE_EPOCH:-$(git log -1 --format=%ct)}
umask 022
mkdir -p "$out/fetched"
out=$(realpath "$out")

# fetch FILE URL KIND SUM
fetch() {
  file=$out/fetched/$1
  [ -f "$file" ] || { curl -fsSL --retry 3 -o "$file.new" "$2" && mv "$file.new" "$file"; } || fail "cannot fetch $2"
  sum=$("$bin" -p 'crypto.hash(process.argv[1], fs.readFileSync(process.argv[2]), process.argv[3])' "$3" "$file" "$5")
  [ "$sum" = "$4" ] || { rm -f "$file"; fail "$2 has the sum $sum, not $4"; }
}
fetch "node-v$NODE-headers.tar.xz" "https://nodejs.org/dist/v$NODE/node-v$NODE-headers.tar.xz" sha256 "$NODE_SUM" hex
fetch "npm-$NPM.tgz" "https://registry.npmjs.org/npm/-/npm-$NPM.tgz" sha512 "$NPM_SUM" base64

to=$out/$name
rm -rf "$to"
mkdir -p "$to/bin" "$to/lib/node_modules/npm" "$to/share/man/man1" "$to/share/doc/bode/blood"
cp "$bin" "$to/bin/node"
ln -s node "$to/bin/bode"
ln -s ../lib/node_modules/npm/bin/npm-cli.js "$to/bin/npm"
ln -s ../lib/node_modules/npm/bin/npx-cli.js "$to/bin/npx"
tar -xJf "$out/fetched/node-v$NODE-headers.tar.xz" -C "$to" --no-same-owner --strip-components=1 --exclude='include/node/openssl' "node-v$NODE/include"
tar -xzf "$out/fetched/npm-$NPM.tgz" -C "$to/lib/node_modules/npm" --no-same-owner --strip-components=1
cp LICENSE NOTICE "$to/"
sed "s/@VERSION@/$version/; s/@NODE@/$NODE/; s/@NPM@/$NPM/" tools/pack/README.md > "$to/README.md"
sed "s/@VERSION@/$version/; s/@DATE@/$(date -u -d "@$time" +%Y-%m-%d)/" tools/pack/bode.1 > "$to/share/man/man1/bode.1"
echo '.so man1/bode.1' > "$to/share/man/man1/node.1"
for f in LICENSE THIRD-PARTY-NOTICES.md UNICODE-LICENSE.txt; do cp "$blood/$f" "$to/share/doc/bode/blood/"; done
# what the machine or an archive said about modes and times does not matter: programs are 755, the rest 644
find "$to" -type d -exec chmod 755 {} +
find "$to" -type f -perm -u+x -exec chmod 755 {} +
find "$to" -type f ! -perm -u+x -exec chmod 644 {} +
find "$to" -exec touch -h -d "@$time" {} +

[ "$("$to/bin/node" -p 'process.config.variables.node_prefix')" = "$to" ] || fail "the program does not find its folder"
LC_ALL=C tar -C "$out" --format=ustar --sort=name --owner=0 --group=0 --numeric-owner --mtime="@$time" -cf "$out/$name.tar" "$name"
gzip -9nc "$out/$name.tar" > "$out/$name.tar.gz" & zipped=$!
xz -T1 -6c "$out/$name.tar" > "$out/$name.tar.xz"
wait $zipped
rm "$out/$name.tar"
(cd "$out" && sha256sum "$name.tar.gz" "$name.tar.xz" | tee "$name.sha256" && du -sh "$name" "$name.tar.gz" "$name.tar.xz")
