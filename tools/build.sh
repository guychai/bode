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
blood build -o "$out" --symbols "$@"
"$out" tools/gen_image.mjs "$out"
