#!/bin/sh
# Builds bode: `blood build`, and then the binary adds the library to itself, loaded and compiled (docs/ARCHITECTURE.md, "The library's image").
#
#   tools/build.sh [OUT] [options of blood build]      ./bode
set -e
cd "$(dirname "$0")/.."
out=bode
case "${1:-}" in '' | -*) ;; *) out=$1; shift ;; esac
case "$out" in */*) ;; *) out=./$out ;; esac
# built by what it does most (tools/profile.sh), unless told otherwise
case " $* " in *' --pgo'* | *' --dev '*) ;; *) set -- --pgo "use=$PWD/tools/bode.profdata" "$@" ;; esac
# with the oldest names of the C library that will do, so that bode starts on old systems too (tools/glibc.sh)
if [ "$(uname -sm)" = 'Linux x86_64' ]; then
  tools/glibc.sh target/glibc
  export BLOOD_CC="$PWD/target/glibc/clang" BLOOD_NO_RELR=1
fi
export BLOOD_CPU=x86-64-v2
blood build -o "$out" "$@"
"$out" tools/gen_image.mjs "$out"
