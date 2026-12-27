#!/bin/bash
# run.sh OUT ROUNDS SETS...: the table of docs/ALLOCATION.md; each set is "header values old". Prints the least of the rounds with table.py.
cd "$(dirname "$0")"; out=$1; rounds=$2; shift 2; bin=$(mktemp); gcc -O2 -o $bin model.c || exit 1
for r in $(seq $rounds); do for set in "$@"; do read h v old <<< "$set"; for s in 0.1 5 50; do for d in ${D:-now a slot slots full sticky stickyn b c}; do
  ${CAP:-} $bin $d $h $v $s 20000 $old 1.6e7 1 >> $out; done; done; done; done; rm $bin
