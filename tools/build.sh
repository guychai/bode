#!/bin/sh
# Builds bode: `blood build`, and then the binary adds the library to itself, loaded and compiled (docs/ARCHITECTURE.md, "The library's image").
#
#   tools/build.sh [OUT] [options of blood build]      ./bode
set -e
cd "$(dirname "$0")/.."
out=bode slow=
case "${1:-}" in '' | -*) ;; *) out=$1; shift ;; esac
case "$out" in */*) ;; *) out=./$out ;; esac
# built by what it does most (tools/profile.sh), unless told otherwise
case " $* " in
  *' --pgo'* | *' --dev '*) ;;
  *)
    # (the profile has the format of LLVM 19, which older ones cannot read)
    major=$(clang --version | sed -n 's/.*clang version \([0-9]*\).*/\1/p')
    if [ "${major:-0}" -ge 19 ]; then set -- --pgo "use=$PWD/tools/bode.profdata" "$@"
    else slow="tools/build.sh: bode is built without its profile and slower for it: Clang ${major:-of an unknown version} cannot read tools/bode.profdata, Clang 19 or newer can"; echo "$slow" >&2; fi ;;
esac
# with the oldest names of the C library that will do, so that bode starts on old systems too (tools/glibc.sh)
case "$(uname -sm)" in 'Linux x86_64' | 'Linux aarch64')
  tools/glibc.sh target/glibc
  export BLOOD_CC="$PWD/target/glibc/clang" BLOOD_NO_RELR=1 ;;
esac
if [ "$(uname -sm)" = 'Linux x86_64' ]; then
  # for all processors with x86-64-v2, where Blood would take v3. By this name and not `x86-64-v2`, for which LLVM makes rotations of slow instructions
  # ("Old processors" in docs/ARCHITECTURE.md)
  export BLOOD_CPU="${BLOOD_CPU:-nehalem}"
fi
if [ "$(uname -sm)" = 'Linux aarch64' ]; then
  # for all processors with arm64, as Node: Blood would take v8.2, which a Raspberry Pi 4 does not have
  export BLOOD_CPU="${BLOOD_CPU:--march=armv8-a}"
  # (src/target.blood says why)
  sed -i 's/^pub const ARM64: bool = false$/pub const ARM64: bool = true/' src/target.blood
  trap "sed -i 's/^pub const ARM64: bool = true$/pub const ARM64: bool = false/' src/target.blood" EXIT
fi
blood build -o "$out" "$@"
"$out" tools/gen_image.mjs "$out"
[ -z "${slow:-}" ] || echo "$slow" >&2
