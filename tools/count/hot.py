#!/usr/bin/env python3
# samp.py raw bin [jitmap] : top functions by self; with -c NAME the callers of NAME
import sys,re,bisect,subprocess,collections,os
want=sys.argv.pop(1); args=sys.argv[1:]; callers=None; top=45
if '-c' in args: i=args.index('-c'); callers=args[i+1]; del args[i:i+2]
jc=None
if '-j' in args: i=args.index('-j'); jc=args[i+1]; del args[i:i+2]
if '-n' in args: i=args.index('-n'); top=int(args[i+1]); del args[i:i+2]
raw,binp=args[0],args[1]; jm=args[2] if len(args)>2 else None
maps=[];S=[];XS=[]
for l in open(raw):
    if l[0]=='M':
        p=l[2:].split(); a,b=[int(x,16) for x in p[0].split('-')]; maps.append((a,b,p[1],int(p[2],16),p[5] if len(p)>5 else ''))
    else:
        q=l.split('|'); S.append([int(x,16) for x in q[0].split()[1:]])
        if len(q)>1: XS.append([int(x,16) for x in q[1].split()])
base=min(a for a,b,p,o,f in maps if o==0 and os.path.basename(f)==os.path.basename(os.path.realpath(binp)))
def syms(path,dyn=False):
    r=[]
    for l in subprocess.run(['nm','-n','-S']+(['-D'] if dyn else [])+[path],capture_output=True,text=True).stdout.splitlines():
        p=l.split()
        if len(p)>=4 and p[2] in 'tTwWiu': r.append((int(p[0],16),int(p[1],16),p[3]))
        elif len(p)==3 and p[1] in 'tT': r.append((int(p[0],16),0,p[2]))
    r.sort(); return r,[x[0] for x in r]
B=syms(binp); pie=B[0] and base>0x10000000
libs={}
J=[]
if jm:
    nm={}; sh=[]
    for l in open(jm,errors='replace'):
        m=re.match(r'^jit: shared (\d+) (.*)$',l)
        if m: sh.append((int(m[1]),m[2])); continue
        m=re.match(r'^jit: (.*)#(\d+) at (\d+) of (\d+)$',l)
        if m: nm[m[2]]=m[1]; continue
        m=re.match(r'^jit: code (\d+) (\d+) #(\d+)',l)
        if m: J.append((int(m[1]),int(m[2]),nm.get(m[3],'')+'#'+m[3]))
    sh.sort(); end=min([j[0] for j in J]+[sh[-1][0]+4096]) if sh else 0
    for i,(x,k) in enumerate(sh): J.append((x,(sh[i+1][0] if i+1<len(sh) else end)-x,'shared '+k))
    J.sort(key=lambda x:x[0])
JA=[j[0] for j in J]
cache={}
def name(pc):
    if pc in cache: return cache[pc]
    r='?'
    for a,b,p,o,f in maps:
        if a<=pc<b:
            if f==os.path.realpath(binp) or os.path.basename(f)==os.path.basename(os.path.realpath(binp)):
                q=pc-base if pie else pc; i=bisect.bisect_right(B[1],q)-1; r=B[0][i][2] if i>=0 else 'bin'
            elif f.startswith('/') and 'memfd' not in f:
                if f not in libs: libs[f]=syms(f,True)
                lb=min(x[0] for x in maps if x[4]==f); i=bisect.bisect_right(libs[f][1],pc-lb)-1
                o=pc-lb
                if 'libc.so' in f and 0xa0400<o<0xa0600: r='SYSCALL'; break
                if 'libc.so' in f and 0xb0000<o<0xb6000: r='MALLOC %x'%(o>>8); break
                if 'libc.so' in f and 0x180000<o<0x1b0000: r='MEMCPY..'; break
                r=os.path.basename(f)+'!'+(libs[f][0][i][2] if i>=0 else '?')
            else:
                i=bisect.bisect_right(JA,pc)-1
                if i>=0 and pc<J[i][0]+J[i][1]: r='JIT '+J[i][2]
                else: r=(f or 'anon')+(' x' if 'x' in p else '')
            break
    r=re.sub(r'^blood\$(?:bode_)?','',r); r=re.sub(r'_[0-9a-f]{38,}[$].*$|[$][0-9a-f]{32}$','',r); cache[pc]=r; return r


h=collections.Counter()
for x in S:
    if re.sub('_[0-9a-f]{16,}.*','',name(x[0]))==want: h[x[0]-base if pie else x[0]]+=1
t=sum(h.values()); lo2=[b for b in B[0] if re.sub(r'^blood\$(?:bode_)?','',b[2]).startswith(want)]
b=[b for b in B[0] if b[0]<=max(h,key=h.get)<b[0]+b[1]][0]
d=subprocess.run(['objdump','-d','--no-show-raw-insn','-M','intel','--start-address=%d'%b[0],'--stop-address=%d'%(b[0]+b[1]),args[1]],capture_output=True,text=True).stdout.splitlines()
L=[]
for l in d:
    m=re.match(r'\s*([0-9a-f]+):\s+(.*)',l)
    if m: L.append((int(m[1],16),re.sub(r'<[^>]*blood[^>]*>','',m[2])))
keep=set()
for k,(a,_) in enumerate(L):
    if h.get(a,0)>=t*0.012: keep.update(range(max(0,k-7),k+2))
last=-1
for k in sorted(keep):
    if k!=last+1: print('   ...')
    last=k; a,x=L[k]; print('%5.1f %x %s'%(100*h.get(a,0)/t,a-b[0],x[:90]))
