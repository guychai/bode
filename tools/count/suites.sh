# suites.sh NAME [KIND] : the runs of a suite as tools/suitetest.mjs starts them, in its sandbox with Node and with bode: time, and what the CPU profiles of all its processes say
N=$1
node tools/suitetest.mjs --prepare $N 2>&1 | tail -2
C=$2
K=$(cat tools/count/kids.js)
echo "== time"; node tools/suitetest.mjs --in $N bash -c "shopt -s globstar; TIMEFORMAT='%R s, cpu %U + %S'; for i in 1 2; do time ( $C ) > /tmp/o 2>&1; done; tail -n 4 /tmp/o | cut -c1-200" 2>&1
echo "== profile"; node tools/suitetest.mjs --in $N bash -c "mkdir /tmp/prof; NODE_OPTIONS='--cpu-prof --cpu-prof-dir=/tmp/prof' bash -c \"shopt -s globstar; \$0\" > /tmp/o 2>&1; node -e \"\$1\" /tmp/prof" "$C" "$K" 2>&1
