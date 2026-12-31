# hot.sh CASE NAME...
export ONLY=$1 PKG=/tmp/pkg DUMP=1; shift
BODE_JIT=map perf record -q -F 8000 -o /tmp/p ./bode tools/tmp/tpl.js > /tmp/o 2> /tmp/m; us=$(tail -1 /tmp/o | awk '{print $2}'); echo "=== bode $ONLY $us"
perf script -i /tmp/p -F ip 2>/dev/null | python3 tools/tmp/hot.py $us "$@"
