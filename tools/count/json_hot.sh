gcc -O2 -shared -fPIC -o /tmp/samp.so tools/count/samp.c -ldl -lrt
for k in $1; do rm -f /tmp/smp.*; LD_PRELOAD=/tmp/samp.so SAMP_OUT=/tmp/smp SAMP_US=250 ./bode tools/count/json_one.js $k > /dev/null; echo "== $k"; python3 -I tools/count/hot.py ${2:-bode.Vm.json_plain} $(ls -S /tmp/smp.* | head -1) $PWD/bode; done
