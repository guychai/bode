#!/bin/bash
# Makes tools/bode.profdata anew: what bode's own code does most, which tools/build.sh has the compiler lay out and inline by.
#
#   tools/profile.sh [DIR]      DIR for what is made on the way (default: a new folder in $TMPDIR); a bode with counters that is there already is used
#
# Builds bode with counters, has it do what programs do, and puts the counts together. What it does: each program of tests/packages (which it installs,
# see tools/packagetest.mjs), the large ones and the servers of tools/profile/large.mjs, the smoke tests and the benchmarks. Each of these counts the
# same, however long it runs: or the longest loops alone would decide what is hot, and loading a program, which each does once, would be cold.
# Needs `llvm-profdata` of an LLVM no older than Blood's, or its path in LLVM_PROFDATA, and JOBS=2 says how many programs run at a time.
# Worth doing after large changes of src/: functions that have changed since are built without a profile, all others keep theirs.
set -e
cd "$(dirname "$0")/.."
root=$PWD
# that of the Clang which reads the result: newer ones write what older ones cannot read
own=/usr/lib/llvm-$(clang --version | sed -n 's/.*clang version \([0-9]*\).*/\1/p')/bin/llvm-profdata
merge=${LLVM_PROFDATA:-$([ -x "$own" ] && echo "$own" || command -v llvm-profdata || ls -d /usr/lib/llvm-*/bin/llvm-profdata 2>/dev/null | sort -V | tail -1)}
[ -x "$merge" ] || { echo "no llvm-profdata: set LLVM_PROFDATA" >&2; exit 1; }
dir=$(realpath -m "${1:-$(mktemp -d)}")
mkdir -p "$dir/raw" "$dir/logs"
export LLVM_PROFILE_FILE="$dir/build.profraw"
if [ ! -x "$dir/bode" ]; then
  # with the library's image, as programs start with it
  blood build -o "$dir/bode.new" --pgo "generate=$dir/raw"
  "$dir/bode.new" tools/gen_image.mjs "$dir/bode.new"
  mv "$dir/bode.new" "$dir/bode"
fi
names=$(node tools/packagetest.mjs --list) # (installs the packages)

# one NAME COMMAND...: with counters of its own, of which some processes write to one file each
one() {
  local name=$1 start=$SECONDS; shift
  mkdir -p "$dir/raw/$name"
  LLVM_PROFILE_FILE="$dir/raw/$name/%4m.profraw" "$@" > "$dir/logs/$name" 2>&1 || echo "$name: not all well, see $dir/logs/$name (some take too long with counters; what ran counts)"
  echo "$name: $((SECONDS - start)) s"
}
export -f one; export dir
{
  echo "smoke node tools/smoketest.mjs --bin $dir/bode --jobs 1 --timeout 300000"
  for n in tsc eslint prettier babel serve; do echo "large-$n env -C $root/third_party/packages $dir/bode $root/tools/profile/large.mjs $n"; done
  echo "bench $dir/bode tools/bench/suite.js"
  for n in $names; do echo "$n node tools/packagetest.mjs $n --bin $dir/bode"; done
} | xargs -P "${JOBS:-2}" -d '\n' -I{} bash -c 'one {}'

# each to the same sum of counts
list=()
for raw in "$dir"/raw/*/; do
  name=$(basename "$raw") good=()
  # a process that was stopped while it wrote leaves a file that cannot be read
  for f in "$raw"*.profraw; do "$merge" merge --sparse -o "${f%.profraw}.profdata" "$f" 2> /dev/null && good+=("${f%.profraw}.profdata") || true; done
  [ ${#good[@]} -gt 0 ] || { echo "$name: no counts"; continue; }
  "$merge" merge --sparse -o "$dir/$name.profdata" "${good[@]}"
  sum=$("$merge" show --detailed-summary "$dir/$name.profdata" | sed -n 's/^Total count: //p')
  weight=$((1000000000000 / sum)); [ $weight -gt 0 ] || weight=1
  echo "$name: $sum counts, times $weight"
  list+=("--weighted-input=$weight,$dir/$name.profdata")
done
"$merge" merge --sparse -o tools/bode.profdata "${list[@]}"
"$merge" show tools/bode.profdata | tail -4
echo "$SECONDS s"
