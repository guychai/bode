gcc -O2 -shared -fPIC -o /tmp/samp.so tools/count/samp.c -ldl -lrt
echo 'process.stderr.write("");' > /tmp/e.js; BODE_JIT=log,map ./bode /tmp/e.js 2>&1 | grep -c shared
for k in "Object.is" "Date.getTime" "isFinite" "Error.captureStack.."; do rm -f /tmp/smp.*; LD_PRELOAD=/tmp/samp.so SAMP_OUT=/tmp/smp SAMP_US=250 ./bode tools/count/nat_calls.js "$k" 1 > /dev/null
 f=$(ls -S /tmp/smp.* | head -1); echo "$k: $(python3 -I tools/count/top.py $f $PWD/bode)"; done
f=$(ls -S /tmp/smp.* | head -1); rm -f /tmp/smp.*; LD_PRELOAD=/tmp/samp.so SAMP_OUT=/tmp/smp SAMP_US=250 ./bode tools/count/nat_calls.js "Object.is" 1; f=$(ls -S /tmp/smp.* | head -1)
for n in bode.Vm.jit_handle_in bode.Vm.jit_through bode.Vm.jit_handle bode.Vm.call_native bode.Vm.native_object; do echo "== $n"; python3 -I tools/count/hot.py $n $f $PWD/bode 2>/dev/null | head -70; done
python3 -I - $f <<'P'
import sys,collections
m=[];c=collections.Counter()
for l in open(sys.argv[1]):
    if l[0]=='M':
        p=l[2:].split();a,b=[int(x,16) for x in p[0].split('-')]
        if 'x' in p[1] and (len(p)<6 or not p[5].startswith('/') or 'memfd' in p[5]): m.append((a,b))
    else:
        pc=int(l.split()[1],16)
        for a,b in m:
            if a<=pc<b: c[pc-a]+=1
t=sum(c.values());print('machine code',t)
for k,v in sorted(c.items()):
    if v>t*0.01: print(hex(k),round(100*v/t,1))
P
./bode tools/count/nat_calls.js
