# Native addons with their own binaries, in the main thread and in workers.
main() { local n; for n in $(sed -n "$1" /tmp/list); do t "$n" node uses.cjs "$n"; done; }
threads() { local n; for n in $(sed -n "$1" /tmp/list); do t "$n, threads" node uses.cjs "$n" threads; done; }
node uses.cjs --list > /tmp/list
one() { main '1~2p'; }; two() { main '2~2p'; }; three() { threads '1~2p'; }; four() { threads '2~2p'; }
parts one two three four
