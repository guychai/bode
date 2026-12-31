# prof.sh CASE TOP
export ONLY=$1 PKG=/tmp/pkg
BODE_JIT=map perf record -q -F 4000 -o /tmp/p ./bode tools/tmp/tpl.js > /tmp/o 2> /tmp/m; us=$(tail -1 /tmp/o | awk '{print $2}'); echo "=== bode $1 $us"
perf script -i /tmp/p -F ip,sym 2>/dev/null | python3 tools/tmp/prof.py /tmp/m $us $2
perf record -q -F 4000 -o /tmp/p2 node --perf-basic-prof tools/tmp/tpl.js > /tmp/o 2>/dev/null; us=$(tail -1 /tmp/o | awk '{print $2}'); echo "=== node $1 $us"
perf script -i /tmp/p2 -F ip,sym 2>/dev/null | python3 tools/tmp/prof.py - $us $2
