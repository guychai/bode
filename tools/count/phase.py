#!/usr/bin/env python3
# samp.py raw bin [jitmap] : top functions by self; with -c NAME the callers of NAME
import sys,re,bisect,subprocess,collections,os
args=sys.argv[1:]; callers=None; top=45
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

GROUPS=[
 ('free',r'heap_end|sweep|free_obj|free_late|free_beside|release_group|heap_stop|trim_|map_release|buf_died|let_go|drop_script|tidy_end|jit_free_bytes|open_group'),
 ('mark',r'mark_|Vm\.mark|jit_mark|collect_roots|shared mark|tidy_trace|tidy_look'),
 ('gc rest',r'Vm\.gc$|Vm\.collect|heap_begin|tidy_'),
 ('regex code',r'rx_jit|rx_compile|RxProg|rx_code|jit_rx|jit_regexp|Rx.*[Pp]arse'),
 ('jit',r'jit_compile|jit_start|jit_translate|jit_path|Vm\.jit_op$|jit_end|jit_begin|jit_scan|Jc\.|Asm\.|jit_link|jit_extend|jit_install|jit_write_code|jit_overwrite|jit_made'),
 ('parse',r'Parser\.|Lexer\.|parse_program|parse_text|StrPool'),
 ('bytecode',r'Compiler\.|find_names|compile_|fuse|load_program|install_code|finish_compiler|add_compiled'),
 ]
G=[(n,re.compile(r)) for n,r in GROUPS]
cat=collections.Counter(); det=collections.defaultdict(collections.Counter)
lo=min(a for a,b,p,o,f in maps if 'x' in p and os.path.basename(f)==os.path.basename(binp)); hi=max(b for a,b,p,o,f in maps if 'x' in p and os.path.basename(f)==os.path.basename(binp))
for s,x in zip(S,XS):
    n0=name(s[0])
    if n0.startswith('JIT'):
        g=('mark' if 'mark' in n0 else 'free') if re.search('mark|sweep',n0) else ('shared machine code' if 'shared' in n0 else 'machine code of functions')
        cat[g]+=1; det[g][n0]+=1; continue
    ns=[n0]+[name(w) for w in x if lo<=w<hi]
    # system calls: what lies on the stack is partly old, so only the nearest names say whose they are. The lines that BODE_JIT=map writes do not count
    if n0.startswith('SYSCALL') or re.search('sem_trywait|alloca_cutoff|MALLOC b48',n0):
        near=' '.join(ns[1:4])
        if 'write_err' in near or 'jit_' in near and 'write' in near: cat['(own)']+=1; continue
        cat['kernel']+=1; det['kernel'][' < '.join(re.sub('_[0-9a-f]{16,}.*','',q) for q in ns[1:3])]+=1; continue
    g=None
    for n in ns:
        for gn,r in G:
            if r.search(n): g=gn; break
        if g: break
        if n in ('bode.Vm.call_native','bode.Vm.native_call','bode.Vm.exec_op','bode.Vm.exec'): break
    if not g:
        # a native function is what call_native calls
        nat=None
        for a,b in zip(ns,ns[1:]):
            if b=='bode.Vm.call_native' : nat=a; break
        if nat and nat!='bode.Vm.exec' and nat!='bode.Vm.jit_handle': g='native functions'; det[g][nat]+=1; cat[g]+=1; continue
        if n0=='bode.Vm.exec' or n0=='bode.Vm.enter_closure': g='interpreter: exec'
        elif n0.startswith('SYSCALL') or n0.startswith('libc.so.6!m') : g='kernel, memory'
        elif any(n=='bode.Vm.jit_handle' or n=='bode.Vm.jit_step' for n in ns[:8]): g='steps out of machine code'
        elif 'bode.Vm.exec' in ns or 'bode.Vm.exec_op' in ns: g='interpreter: rest'
        else: g='other'
    cat[g]+=1; det[g][n0]+=1
import json
libc=collections.Counter(n for n in (name(x[0]) for x in S) if not n.startswith(('bode','JIT','std','__blood')))
top={g:dict(det[g].most_common(12)) for g in det}
print(json.dumps({'n':len(S)-cat.pop('(own)',0),'cat':dict(cat),'top':top,'libc':dict(libc.most_common(14))}))
