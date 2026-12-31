#!/usr/bin/env python3
# What Node's main thread does, by the kinds of phase.py: node_phase.py SAMPLES NODE PERFMAP
import sys,re,bisect,subprocess,collections,os,json
raw,binp,pm=sys.argv[1:4]
binp=os.path.realpath(binp)
maps=[];S=[];XS=[]
for l in open(raw):
    if l[0]=='M':
        p=l[2:].split(); a,b=[int(x,16) for x in p[0].split('-')]; maps.append((a,b,p[1],int(p[2],16),p[5] if len(p)>5 else ''))
    else:
        q=l.split('|'); S.append(int(q[0].split()[1],16)); XS.append([int(x,16) for x in q[1].split()] if len(q)>1 else [])
def syms(path,dyn=False):
    r=[]
    for l in subprocess.run(['nm','-n','-C']+(['-D'] if dyn else [])+[path],capture_output=True,text=True).stdout.splitlines():
        p=l.split(' ',2)
        if len(p)==3 and p[0] and p[1] in 'tTwWiu': r.append((int(p[0],16),p[2]))
    r.sort(); return [x[0] for x in r],[x[1] for x in r]
B=syms(binp); own=[m for m in maps if os.path.basename(m[4])==os.path.basename(binp)]
base=min(m[0] for m in own); pie=B[0][0]<0x100000 or base>0x10000000
lo=min(m[0] for m in own if 'x' in m[2]); hi=max(m[1] for m in own if 'x' in m[2])
J=[]
for l in open(pm,errors='replace'):
    p=l.rstrip('\n').split(' ',2)
    if len(p)==3: J.append((int(p[0],16),int(p[1],16),p[2]))
# (code moves and its place is used again: the last one counts)
last={}
for i,(a,n,k) in enumerate(J): last[a]=(n,k)
JA=sorted(last)
libs={};cache={}
def name(pc):
    if pc in cache: return cache[pc]
    r='?'
    for a,b,p,o,f in maps:
        if a<=pc<b:
            if os.path.basename(f)==os.path.basename(binp):
                q=pc-base if pie else pc; i=bisect.bisect_right(B[0],q)-1; r=B[1][i]
            elif f.startswith('/'):
                if f not in libs: libs[f]=syms(f,True)
                lb=min(x[0] for x in maps if x[4]==f); i=bisect.bisect_right(libs[f][0],pc-lb)-1; r='LIB '+os.path.basename(f)+'!'+(libs[f][1][i] if i>=0 else '?')
            elif 'vdso' in f: r='LIB vdso'
            else: r='CODE'
            break
    if r in ('?','CODE'):
        i=bisect.bisect_right(JA,pc)-1
        if i>=0 and pc<JA[i]+last[JA[i]][0]: r='JIT '+last[JA[i]][1]
    cache[pc]=r; return r
R=[('collections',r'v8::internal::(Heap::|HeapAllocator|Scaveng|MarkCompact|Mark|Sweeper|Evacuat|PagedS|PagedNew|SemiSpace|NewSpace|NewLarge|MemoryAllocator|MemoryChunk|MutablePage|Page|Concurrent(Mark|Mini)|Minor|IncrementalMark|Young|GCTracer|GlobalHandles|GCIdle|FreeList|WeakObj|Array(Buffer)?Sweeper|ExternalString|LocalHeap|StringForw|EphemeronRem|RememberedSet|Slot|TypedSlot|HeapVisitor|BodyDescriptor|ObjectVisitor|RootVisitor|SafepointS|IsolateSafepoint|CollectionBarrier|ParallelWork)|cppgc|heap::base|Builtins_RecordWrite|Builtins_Ephemeron|WriteBarrier'),
 ('making machine code',r'turboshaft|v8::internal::(compiler|maglev|baseline|Optimized|OptimizingCom|TurboFan|Pipeline|Turbo|Tiering|Deoptim|MacroAssembler|Assembler|TranslatedState|LazyDeopt|Factory::CodeB|Code::|Relocat|InstructionStream|Runtime_(Compile|Notify)|RegExp|Irregexp|NativeRegExp|Safepoint)|Sparkplug|MidTierRegister'),
 ('parsing, byte code',r'v8::internal::(Parser|PreParser|Scanner|Utf|BufferedCh|ParserBase|interpreter::|Ast|Declaration|Scope|FunctionLiteral|Compiler|UnoptimizedCompil|Rewriter|Processor|Zone|Expression|Variable|BackgroundCompile|LazyCompile|ParseInfo|Script|SharedFunctionInfo::|Preparse|ConsumedPre|ProducedPre|FeedbackMetadata|Feedback(Vector|Cell)::|Runtime_CompileLazy)|v8::ScriptCompiler'),
]
R=[(k,re.compile(r)) for k,r in R]
cat=collections.Counter(); det=collections.defaultdict(collections.Counter)
def handler(n): return n.startswith('Builtins_') and (n.endswith('Handler') or n.startswith('Builtins_BytecodeHandler') or 'InterpreterE' in n or 'InterpreterP' in n)
def short(n): return re.sub(r'\(.*','',n)[-70:]
for pc,x in zip(S,XS):
    n=name(pc)
    n=re.sub(r'^JIT (Builtin|BytecodeHandler):',lambda m:'Builtins_'+('BytecodeHandler' if m[1]!='Builtin' else ''),n)
    if n.startswith('JIT') or n in('CODE','?'):
        m=re.match(r'JIT \w+:([*^+~]?)',n); k=m[1] if m else ''
        g={'*':'code: TurboFan','+':'code: Maglev','^':'code: Sparkplug','~':'interpreter'}.get(k,'code: other')
        cat[g]+=1; det[g][n[:60]]+=1; continue
    if n.startswith('Builtins_') and not re.search('RecordWrite|Ephemeron',n):
        g='interpreter' if handler(n) else 'builtins: properties' if re.search(r'IC|GetProperty|SetProperty|HasProperty|Megamorphic|Stub|CloneObject|FastNewObject|FastNewClosure|CreateObject|CreateArrayL|CreateShallow|GetOwn|KeyedHas|Context',n) else 'builtins: calls' if re.search(r'Call|Construct|JSEntry|CEntry|Adaptor|Arguments|Trampoline|CompileLazy|InstantiateAsm|Baseline|Tier',n) else 'builtins: the rest'
        cat[g]+=1; det[g][n]+=1; continue
    ns=[n]+[name(w) for w in x if lo<=w<hi]
    near=' '.join(ns[1:7])
    if re.search(r'FPrint|FileLogger|PerfBasicLogger|LinuxPerf|LogFile|OFStreamBase|ToCString|CodeEventLogger|NameBuffer',near+n): cat['(own)']+=1; continue
    if n.startswith('LIB') and re.search('uv_cond_signal|PostTask|PostJob|NotifyConcur',near): cat['waking and waiting for threads']+=1; det['waking and waiting for threads'][short(ns[1])]+=1; continue
    if n.startswith('LIB') and re.search('uv_cond_wait|uv_sem_wait|uv_mutex|uv_barrier|uv__io_poll|ConditionVariable|Semaphore|DefaultJobState::Join|JobHandle',near): cat['waking and waiting for threads']+=1; det['waking and waiting for threads'][short(ns[1])]+=1; continue
    if n.startswith('LIB') and 'uv__fs' in near: cat['files']+=1; det['files'][short(ns[1])]+=1; continue
    g=None
    for q in ns[:14]:
        for k,r in R:
            if r.search(q): g=k; break
        if g or q.startswith('Builtins_CEntry'): break
    if not g: g='kernel, memory' if n.startswith('LIB') else 'runtime (C++)'
    cat[g]+=1; det[g][short(n)+(' < '+short(ns[1]) if n.startswith('LIB') and len(ns)>1 else '')]+=1
cat.pop('(own)',0)
t=sum(cat.values())
print(json.dumps({'n':t,'cat':dict(cat),'top':{g:dict(det[g].most_common(14)) for g in det}}))
if len(sys.argv)>4:
    for g,c in cat.most_common(): print('%6d %5.1f%% %s: %s'%(c,100*c/t,g,', '.join('%s %d'%z for z in det[g].most_common(9))))
