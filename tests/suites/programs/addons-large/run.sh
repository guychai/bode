# As in ../addons, with addons of hundreds of megabytes: one after the other, as each takes memory and threads as it likes.
for n in $(node uses.cjs --list); do LIMIT=90 t "$n" node uses.cjs "$n"; done
for n in $(node uses.cjs --list | grep -v temporalio); do LIMIT=90 t "$n, threads" node uses.cjs "$n" threads; done
