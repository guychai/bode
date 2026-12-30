# Runs a program of tests/suites/programs: a script of bash that calls `t NAME COMMAND...` for each thing it tries. What that prints,
# and how it ends, is compared between Node and bode. `SORTED=1 t ...` sorts the lines.
export NO_COLOR=1 CI=1
t() {
  local name=$1; shift
  echo "== $name"
  # (what several processes or threads print comes in any order)
  if [ -n "$SORTED" ]; then local out; out=$(mktemp); timeout -k 5 "${LIMIT:-60}" "$@" > "$out" 2>&1; set -- $?; sort "$out"; else timeout -k 5 "${LIMIT:-60}" "$@" 2>&1; set -- $?; fi
  echo "
ended with $1"
}
# starts a server; `ready PORT`, waits for it, `stop` ends it as ctrl-c does
serve() { setsid "$@" > /tmp/server.txt 2>&1 & SERVER=$!; }
ready() { for _ in $(seq 150); do (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null && return; sleep 0.2; done; echo "nobody at port $1"; cat /tmp/server.txt; }
stop() { (sleep 10; kill -KILL -"$SERVER") 2> /dev/null & local late=$!; kill -INT -"$SERVER"; wait "$SERVER"; echo "server ended with $?"; kill $late 2> /dev/null; }
# runs functions of the script at the same time, each with a home folder of its own, and prints what they printed in this order
parts() {
  local p
  for p in "$@"; do mkdir -p "/tmp/parts/$p"; (export HOME=/tmp/parts/$p; "$p") > "/tmp/parts/$p.txt" 2>&1 & done
  for p in "$@"; do while [ -n "$(jobs -rp | grep -vx "${SERVER:-none}")" ]; do sleep 0.1; done; cat "/tmp/parts/$p.txt"; done
}
script=$1; shift; . "./$script" "$@"
