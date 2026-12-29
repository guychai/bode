#!/bin/sh
# Makes tools/bode.profdata anew: what bode's own code does most, which tools/build.sh has the compiler lay out and inline by.
#
#   tools/profile.sh [DIR]      DIR for what is made on the way (default: a new folder in $TMPDIR)
#
# Builds bode with counters, has it run the smoke tests, the benchmarks and the programs of npm packages (which it installs, see
# tools/packagetest.mjs), and puts the counts together. Needs `llvm-profdata` of an LLVM no older than Blood's, or its path in LLVM_PROFDATA.
# Worth doing after large changes of src/: functions that have changed since are built without a profile, all others keep theirs.
set -e
cd "$(dirname "$0")/.."
merge=${LLVM_PROFDATA:-$(command -v llvm-profdata || ls -d /usr/lib/llvm-*/bin/llvm-profdata 2>/dev/null | sort -V | tail -1)}
[ -x "$merge" ] || { echo "no llvm-profdata: set LLVM_PROFDATA" >&2; exit 1; }
dir=${1:-$(mktemp -d)}
mkdir -p "$dir/raw" "$dir/good"
blood build -o "$dir/bode" --pgo "generate=$dir/raw"
# (some processes at a time, each with a file of its own that later ones add to)
export LLVM_PROFILE_FILE="$dir/raw/%8m.profraw"
node tools/smoketest.mjs --bin "$dir/bode" --jobs 2 || echo "(not all passed: some take too long with counters. What ran counts)"
node tools/packagetest.mjs --bin "$dir/bode" --jobs 2 || echo "(not all passed)"
"$dir/bode" tools/bench/suite.js > "$dir/bench.json"
# a process that was stopped while it wrote leaves a file that cannot be read
for f in "$dir"/raw/*.profraw; do
  "$merge" merge --sparse -o "$dir/good/$(basename "$f" .profraw).profdata" "$f" || rm -f "$dir/good/$(basename "$f" .profraw).profdata"
done
"$merge" merge --sparse -o tools/bode.profdata "$dir"/good/*.profdata
"$merge" show tools/bode.profdata | tail -4
