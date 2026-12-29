#!/bin/sh
# Runs the programs of tests/root as root under Node and bode, and compares: for a machine where that is allowed, such as those of GitHub.
#   sudo tools/roottest.sh NODE BODE
set -eu
[ "$(id -u)" = 0 ] || { echo "not root"; exit 2; }
bad=0
top=$(mktemp -d); trap 'rm -rf "$top"' EXIT; chmod 755 "$top"
# everybody may run these; nobody gets to those in `locked`
mkdir "$top/open" "$top/locked" "$top/tests"; cp -r "$(dirname "$0")/../tests/root/." "$top/tests"; chmod -R a+rX "$top/open" "$top/tests"; chmod 700 "$top/locked"
for p in open locked; do cp -L "$1" "$top/$p/node"; cp -L "$2" "$top/$p/bode"; chmod 755 "$top/$p/node" "$top/$p/bode"; done
# run PLACE PROGRAM TEST: what it prints, without the name of its own directory
run() { dir=$(mktemp -d); chmod 777 "$dir"; status=0; (cd /; timeout 300 "$top/$1/$2" $flags "$top/tests/$3" "$dir" 2>&1) || status=$?; echo "exit $status"; rm -rf "$dir"; }
for test in ids followers locked foreign; do
  place=open; [ $test != locked ] || place=locked
  # C that changes the user by itself: workers as processes do not hear of that
  flags= modes="0 1"; [ $test != foreign ] || { flags="--no-warnings --experimental-ffi"; modes=1; }
  run $place node $test.js > node.txt; echo "== $test"; cut -c1-300 node.txt
  for threads in $modes; do
    export BODE_THREADS=$threads
    run $place bode $test.js > bode.txt
    if diff node.txt bode.txt | cut -c1-600 > diff.txt; [ ! -s diff.txt ]; then echo "same with BODE_THREADS=$threads"; else cat diff.txt; echo "DIFFERENT with BODE_THREADS=$threads"; bad=1; fi
  done
done
export BODE_THREADS=0; flags=
run open bode stopped.js > bode.txt; cat bode.txt
printf 'uid 1 stopped one ended true others Uid: 1 1 1 1\nterminated\nexit 0\n' | diff - bode.txt || { echo "DIFFERENT: a worker that does not answer"; bad=1; }
run open bode stopped_late.js > bode.txt; cat bode.txt
printf 'uid 1 stopped one ended true others Uid: 1 1 1 1\nterminated\nexit 0\n' > node.txt; grep -v '^#' bode.txt | diff node.txt - || { echo "DIFFERENT: a worker that stops answering during the change"; bad=1; }
rm -f node.txt bode.txt diff.txt
exit $bad
