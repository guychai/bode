# As in ../addons, with others.
main() { local n; for n in $(sed -n "$1" /tmp/list); do t "$n" node uses.cjs "$n"; done; }
threads() { local n; for n in $(sed -n "$1" /tmp/threads); do t "$n, threads" node uses.cjs "$n" threads; done; }
node uses.cjs --list > /tmp/list
# In threads Node itself crashes with four of them, and cannot load the metrics a second time.
grep -vxE "@roamhq/wrtc|ffi-rs|node-datachannel|utp-native|@datadog/native-metrics" /tmp/list > /tmp/threads
one() { main '1~2p'; }; two() { main '2~2p'; }; three() { threads '1~2p'; }; four() { threads '2~2p'; }
parts one two three four
