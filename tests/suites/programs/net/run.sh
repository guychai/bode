# Servers and clients of many protocols, and what goes between threads and processes.
some() { local n; for n in $(node uses.cjs --list | sed -n "$1"); do LIMIT=30 t "$n" node uses.cjs "$n"; done; }
one() { some '1~4p'; }; two() { some '2~4p'; }; three() { some '3~4p'; }; four() { some '4~4p'; }
parts one two three four
