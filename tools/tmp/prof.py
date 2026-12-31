# prof.py MAP(stderr of BODE_JIT=map, or -) TOTAL_US TOP < perf script -F ip,sym : microseconds of each function per round
import sys,re,bisect
m=sys.argv[1]; us=float(sys.argv[2]); top=int(sys.argv[3])
names={}; parts=[]; shared=[]
if m!='-':
    for l in open(m,errors='replace'):
        q=re.match(r'jit: (.*?)#(\d+) at \d+ of \d+(?: from (\d+) in (.*))?$',l)
        if q: names[q.group(2)]=(q.group(1) or 'anon')+(':%s:%s'%(q.group(4).split('/')[-1],q.group(3)) if q.group(4) else ''); continue
        q=re.match(r'jit: code (\d+) (\d+) #(\d+)',l)
        if q: parts.append((int(q.group(1)),int(q.group(2)),q.group(3))); continue
        q=re.match(r'jit: shared (\d+) (.*)$',l)
        if q: shared.append((int(q.group(1)),q.group(2)))
parts.sort(); shared.sort(); starts=[p[0] for p in parts]; ss=[s[0] for s in shared]
lo=min([p for p in ss+starts] or [0]); n=0; c={}
first=starts[0] if starts else 0
for l in sys.stdin:
    q=l.split(None,1)
    if not q: continue
    try: ip=int(q[0],16)
    except: continue
    sym=(q[1].strip() if len(q)>1 else '?')
    i=bisect.bisect_right(starts,ip)-1
    if i>=0 and ip<parts[i][0]+parts[i][1]: sym='JS '+names.get(parts[i][2],'#'+parts[i][2])
    else:
        k=bisect.bisect_right(ss,ip)-1
        if k>=0 and ip-ss[k]<40000 and ip<max(ss)+20000: sym='shared '+shared[k][1]
    sym=re.sub(r'0x[0-9a-f]+','',sym); n+=1; c[sym]=c.get(sym,0)+1
for s,k in sorted(c.items(),key=lambda x:-x[1])[:top]: print('%7.2f us %5.1f%%  %s'%(k*us/n,100*k/n,s[:150]))
