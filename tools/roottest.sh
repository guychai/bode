#!/bin/sh
# Runs tests/root/ids.js as root under Node and bode, and compares: for a machine where that is allowed, such as those of GitHub.
#   sudo tools/roottest.sh NODE BODE
set -eu
[ "$(id -u)" = 0 ] || { echo "not root"; exit 2; }
bad=0
run() { dir=$(mktemp -d); chmod 777 "$dir"; "$1" "$(dirname "$0")/../tests/root/ids.js" "$dir" 2>&1; }
run "$1" > node.txt; cat node.txt
for threads in 0 1; do
  export BODE_THREADS=$threads
  run "$2" > bode.txt || true
  if diff node.txt bode.txt; then echo "same with BODE_THREADS=$threads"; else echo "DIFFERENT with BODE_THREADS=$threads"; bad=1; fi
done
exit $bad
