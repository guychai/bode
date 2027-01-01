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
for test in ids followers locked foreign children limited elevated databases; do
  place=open; [ $test != locked ] || place=locked
  flags=; [ $test != foreign ] || flags="--no-warnings --experimental-ffi"
  run $place node $test.js > node.txt; echo "== $test"; cut -c1-300 node.txt
  # (a test that Node does not get through says nothing about bode)
  tail -n 1 node.txt | grep -qx 'exit 0' || { echo "Node fails"; bad=1; }
  run $place bode $test.js > bode.txt
  if diff node.txt bode.txt | cut -c1-600 > diff.txt; [ ! -s diff.txt ]; then echo "same"; else cat diff.txt; echo "DIFFERENT"; bad=1; fi
done
rm -f node.txt bode.txt diff.txt
exit $bad
