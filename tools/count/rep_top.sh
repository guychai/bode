gcc -O2 -shared -fPIC -o /tmp/samp.so tools/count/samp.c -ldl -lrt
for k in "repeat one" "repeat none" "repeat 7" "repeat 80" "padStart 8"; do ./bode tools/count/nat_calls.js "$k"; rm -f /tmp/smp.*; LD_PRELOAD=/tmp/samp.so SAMP_OUT=/tmp/smp SAMP_US=250 ./bode tools/count/nat_calls.js "$k" 1 > /dev/null
 f=$(ls -S /tmp/smp.* | head -1); echo "$k: $(python3 -I tools/count/top.py $f $PWD/bode)" | cut -c1-600; [ "$k" = "repeat one" ] && python3 -I tools/count/hot.py bode.Vm.native_string $f $PWD/bode | head -120; done
