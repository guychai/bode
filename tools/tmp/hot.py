# hot.py TOTAL_US NAME... < perf script -F ip : the places in the machine code of these functions that take the most time, with what is around them
import sys,re,bisect,subprocess
us=float(sys.argv[1]); want=sys.argv[2:]
names={}; parts=[]
for l in open('/tmp/m',errors='replace'):
    q=re.match(r'jit: (.*?)#(\d+) at \d+ of \d+(?: from (\d+) in (.*))?$',l)
    if q: names[q.group(2)]=q.group(1) or 'anon'
for l in open('/tmp/code'):
    a,p,h=l.split(); parts.append((int(a),p,bytes.fromhex(h)))
parts.sort(); starts=[p[0] for p in parts]; hits={}; n=0
for l in sys.stdin:
    q=l.split()
    if not q: continue
    try: ip=int(q[0],16)
    except: continue
    n+=1; i=bisect.bisect_right(starts,ip)-1
    if i>=0 and ip<starts[i]+len(parts[i][2]): hits.setdefault(i,{}); hits[i][ip]=hits[i].get(ip,0)+1
order=sorted(hits,key=lambda i:-sum(hits[i].values()))
for i in order:
    a,p,b=parts[i]; name=names.get(p,'#'+p); s=sum(hits[i].values())
    if want and name not in want: continue
    if s*us/n<0.35: continue
    print('######## %s #%s at %x, %d bytes: %.2f us'%(name,p,a,len(b),s*us/n))
    open('/tmp/x.bin','wb').write(b)
    d=subprocess.run(['objdump','-D','-b','binary','-m','i386:x86-64','-M','intel','--no-show-raw-insn','--adjust-vma=0x%x'%a,'/tmp/x.bin'],capture_output=True,text=True).stdout.split('\n')
    ins=[]
    for x in d:
        q=re.match(r'\s*([0-9a-f]+):\s+(.*)',x)
        if q: ins.append((int(q.group(1),16),q.group(2)))
    show=set()
    for k,(ad,t) in enumerate(ins):
        if hits[i].get(ad,0)*us/n>=max(0.08,us*0.0012): show.update(range(max(0,k-7),k+2))
    last=-1
    for k in sorted(show):
        if last>=0 and k!=last+1: print('   ...')
        ad,t=ins[k]; h=hits[i].get(ad,0); print('%6s %6x  %s'%('%.2f'%(h*us/n) if h*us/n>=0.02 else '',ad-a,t)); last=k
