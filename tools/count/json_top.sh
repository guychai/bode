gcc -O2 -shared -fPIC -o /tmp/samp.so tools/count/samp.c -ldl -lrt
for k in empty number nulls strings ints doubles dictionary tojson texts; do rm -f /tmp/smp.*; LD_PRELOAD=/tmp/samp.so SAMP_OUT=/tmp/smp SAMP_US=250 ./bode tools/count/json_one.js $k > /dev/null; echo "$k: $(python3 -I tools/count/top.py $(ls -S /tmp/smp.* | head -1) $PWD/bode)"; done
