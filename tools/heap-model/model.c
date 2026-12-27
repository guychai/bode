// What objects cost by design of the heap: a model for docs/ALLOCATION.md. Not a part of bode.
//
//   gcc -O2 -o model tools/heap-model/model.c && ./model DESIGN header values survive% live old N young
//
// Every design runs the same program: it makes N objects of some values; of these `survive` percent are kept, in pairs (a parent in a
// random field of one of `live` / 8 holders, and a child it refers to) until the field gets another one. `old` more objects are there from the
// beginning and never change. Collections trace real references, with the prefetching that bode's machine code does.
//
// Designs: now   slot of 152 bytes by number, block of 32 bytes for each property, list of free numbers, sweep of all slots
//          a     slot of 128 bytes by number with 4 values, the rest in a block; free list, sweep of all slots
//          slot  the slots of `a`, with marks beside them and allocation as in `full`: nothing is swept before its place is needed
//          slots  the same with the small collections of `sticky`
//          full  D without generations: cells of any size in blocks of 32 KB, marks beside them, allocation by moving a pointer through what is unmarked
//          sticky  the same; small collections keep the marks of the last ones and trace only from new objects and the remembered set
//          stickyn the same with numbers of 32 bits (address / 16) in place of addresses
//          b     nursery with numbers: a table of addresses, survivors are copied out
//          c     nursery by address: survivors are copied out and references corrected; old objects as in `full`
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <time.h>
#include <sys/mman.h>
typedef uint64_t u64; typedef uint32_t u32; typedef uint8_t u8;
#define ALWAYS static inline __attribute__((always_inline))
#define COLD __attribute__((noinline))
enum { NOW, A, SLOT, FULL, STICKY, STICKYN, SLOTS, B, C };
#define SLOTTED(d) ((d)==A||(d)==SLOT||(d)==SLOTS)
#define W(p) (*(volatile u64*)(p))
#define BLOCK 32768ull
#define FIRST 512ull            // of a block: 256 bytes of marks, and room for more
#define NUM 2ull
#define OBJ 6ull
#define LISTED (1ull << 56)     // in the first word: no barrier needed, as it is new or in the remembered set
#define MARK (1ull << 57)
#define MOVED (1ull << 58)
static double now(void){ struct timespec t; clock_gettime(CLOCK_THREAD_CPUTIME_ID, &t); return t.tv_sec*1e9+t.tv_nsec; }
static u64 room(u64 n){ u8*p=mmap(0,n,3,MAP_PRIVATE|MAP_ANONYMOUS|MAP_NORESERVE,-1,0); if(p==(void*)-1){perror("mmap");exit(1);} return (u64)p; }
// ---- the heap
static u64 hdr, nv, size;                    // of the objects made
static u64 base, cnt;                        // now, a: slots; else: blocks
static u32 *fre; static u64 nfre;            // free numbers
static u64 lists[64];                        // free memory by size / 16
static u64 blocktop, blockend;               // memory for those
static u64 *stack, sp, *rem, nrem;
static u64 run, runend, block, blocks, start, word, since;     // D: the free run, its block, blocks in use, where the last small collection began, the word of marks after the run
static u64 *table; static u32 *made; static u64 nmade, nur, nurtop, nurend;
static u64 budget, livebytes, limit;
static u64 *roots, nroots, prev, crowded=2048*7/8, skipped;
static u64 minors, majors, copied; static double gct, longest;
static u64 allocs, threshold;
ALWAYS u64 at(int d, u64 r){ return d==NOW ? base+r*152 : SLOTTED(d) ? base+r*128 : d==STICKYN ? base+(r<<4) : d==B ? table[r] : r; }
ALWAYS u64 nvals(u64 o){ return W(o)>>8&255; }
ALWAYS u64 bytes(u64 o){ return W(o)>>16&65535; }
ALWAYS u64 val(int d, u64 o, u64 i){ return d==NOW ? W(o+16)+i*32+8 : SLOTTED(d) ? (i<4 ? o+64+i*16 : W(o+16)+(i-4)*16) : o+(W(o)>>32&255)+i*16; }
ALWAYS u64 take(u64 n){ u64 c=n>>4, b=lists[c]; if(b){ lists[c]=W(b); return b; } if(blocktop+n>blockend){ u64 m=4<<20; blocktop=room(m); blockend=blocktop+m; } b=blocktop; blocktop+=n; return b; }
ALWAYS void give(u64 b, u64 n){ W(b)=lists[n>>4]; lists[n>>4]=b; }
// ---- marks beside the cells, one bit for 16 bytes; all bits of a marked cell are set, so that what is free shows without looking at cells
ALWAYS u64* marks(u64 o){ return (u64*)(o&~(BLOCK-1)); }
ALWAYS int marked(u64 o){ u64 g=(o&(BLOCK-1))>>4; return marks(o)[g>>6]>>(g&63)&1; }
ALWAYS void setmark(u64 o, u64 n){ u64 g=(o&(BLOCK-1))>>4, k=n>>4; u64*m=marks(o)+(g>>6); u64 bits=k>=64?~0ull:(1ull<<k)-1; m[0]|=bits<<(g&63); if((g&63)+k>64) m[1]|=bits>>(64-(g&63)); }
static u64 fullness(u64 b){ u64*m=(u64*)(base+b*BLOCK), n=0; for(int i=0;i<32;i++) n+=__builtin_popcountll(m[i]); return n; }
static void collect(int d);
// now, a: the sweep of slots from..to. With LAZY=n in the environment n at a time, when there are no free numbers left.
static u64 lazy, swept, sweepend;
ALWAYS void sweep(int d, u64 from, u64 to){ for(u64 i=from;i<to;i++){ u64 o=at(d,i); if(W(o)&MARK){ W(o)&=~MARK; continue; } if((u8)W(o)==9) continue; u64 b=W(o+16), n=nvals(o); if(b) give(b,d==NOW?(n==2?80:n*32):(n-4)*16); W(o)=9; W(o+16)=0; if(d==NOW){ W(o+24)=0; W(o+32)=0; W(o+40)=0; W(o+144)=0; } else W(o+8)=0; fre[nfre++]=i; } }
COLD static void sweepsome(int d){ while(!nfre&&swept<sweepend){ u64 to=swept+lazy<sweepend?swept+lazy:sweepend; if(d==NOW) sweep(NOW,swept,to); else sweep(A,swept,to); swept=to; } }
// The next free run of at least n bytes.
COLD static void nextrun(int d, u64 n){
  if(since>=budget && nroots && d>=SLOT && d<B) { collect(d); }
  for(;;){
    if(word>=32){ // next block
      for(;;){ block++; if(block>=blocks){ blocks=block+1; W(base+block*BLOCK)=0xffffffff; break; } u64 f=fullness(block); if(f<crowded) break; skipped+=2048-f; if(block==start) start++; }
      word=0; runend=base+block*BLOCK+FIRST; }
    u64 b=base+block*BLOCK, *m=(u64*)b, g=(runend-b)>>4;
    // from g on: the first clear bit, then the next set one
    u64 w=g>>6; if(w>=32){ word=32; continue; }
    u64 x=~m[w]>>(g&63)<<(g&63); while(!x&&++w<32) x=~m[w]; if(w>=32){ word=32; continue; }
    u64 s=w*64+__builtin_ctzll(x); x=m[w]>>(s&63)<<(s&63); while(!x&&++w<32) x=m[w];
    u64 e=w>=32?2048:w*64+__builtin_ctzll(x); runend=b+e*16; word=e>=2048?32:0;
    if(e*16-s*16<n) continue;
    run=b+s*16; since+=(e-s)*16;
    if(d==SLOT||d==SLOTS) for(u64 k=s/8;k<e/8;k++){ u64*f=(u64*)(b+256)+(k>>6); if(!(*f>>(k&63))){ k|=63; continue; } if(*f>>(k&63)&1){ u64 o=b+k*128; give(W(o+16),(nvals(o)-4)*16); *f&=~(1ull<<(k&63)); } }
    return; }
}
ALWAYS u64 bump(int d, u64 n){ if(__builtin_expect(run+n>runend,0)) nextrun(d,n); u64 o=run; run+=n; return o; }
// ---- making an object; its values are for the caller to write
ALWAYS u64 newobj(int d, u64 h, u64 n){
  u64 r, o, s=h+n*16;
  if(d==SLOT||d==SLOTS){ o=bump(d,128); W(o)=1|n<<8|128<<16|(d==SLOTS?LISTED:0); W(o+8)=77; W(o+16)=0; if(n>4){ W(o+16)=take((n-4)*16); u64 k=(o&(BLOCK-1))>>7; ((u64*)((o&~(BLOCK-1))+256))[k>>6]|=1ull<<(k&63); } W(o+24)=0; W(o+32)=0; return (o-base)>>7; }
  if(d==NOW||d==A){
    if(__builtin_expect(allocs>=threshold,0)) collect(d); allocs++;
    if(__builtin_expect(!nfre,0)&&swept<sweepend) sweepsome(d); r=nfre?fre[--nfre]:cnt++; o=at(d,r);
    if(d==NOW){ u64 b=take(n==2?80:n*32); W(o)=1|n<<8; W(o+16)=b; W(o+24)=n; W(o+32)=n; W(o+40)=6; W(o+48)=3; W(o+144)=77; for(u64 i=0;i<n;i++){ W(b+i*32)=5+i; W(b+i*32+24)=7; } }
    else { W(o)=1|n<<8; W(o+8)=77; W(o+16)=n>4?take((n-4)*16):0; W(o+24)=0; W(o+32)=0; }
    return r; }
  if(d==B||d==C){ if(__builtin_expect(nurtop+s>nurend,0)) collect(d); o=nurtop; nurtop+=s; } else o=bump(d,s);
  W(o)=1|n<<8|s<<16|h<<32|LISTED; W(o+8)=77; if(h>=32){ W(o+16)=0; W(o+24)=0; } if(h>=64) W(o+32)=0;
  if(d==B){ r=nfre?fre[--nfre]:cnt++; W(&table[r])=o; made[nmade++]=r; return r; }
  return d==STICKYN ? (o-base)>>4 : o;
}
ALWAYS void setnum(int d, u64 r, u64 i, u64 v){ u64 p=val(d,at(d,r),i); W(p)=NUM; W(p+8)=v; }
ALWAYS void setref(int d, u64 r, u64 i, u64 v){ u64 p=val(d,at(d,r),i); W(p)=OBJ; W(p+8)=v; }
// a store into an object that may be old
ALWAYS void store(int d, u64 r, u64 i, u64 v){ u64 o=at(d,r); if(d>=STICKY && !(((volatile u8*)o)[7]&1)){ W(o)|=LISTED; rem[nrem++]=r; } u64 p=val(d,o,i); W(p)=OBJ; W(p+8)=v; }
// ---- marking
ALWAYS int seen(int d, u64 o){ if(d==NOW||d==A){ if(W(o)&MARK) return 1; W(o)|=MARK; } else { if(marked(o)) return 1; setmark(o,bytes(o)); } return 0; }
ALWAYS void children(int d, u64 o){ u64 n=nvals(o); if(d==NOW){ u64 b=W(o+16); for(u64 i=0;i<n;i++) if((u8)W(b+i*32+8)==OBJ) stack[sp++]=W(b+i*32+16); } else for(u64 i=0;i<n;i++){ u64 p=val(d,o,i); if((u8)W(p)==OBJ) stack[sp++]=W(p+8); } }
ALWAYS u64 mark(int d){ u64 ring[16]={0}, two[16]={0}, k=0, idle=0, live=0;
  while(idle<34){ u64 o=0; if(sp){ u64 r=stack[--sp]; if(d==B) { __builtin_prefetch(&table[r]); o=r+1; } else { o=at(d,r); __builtin_prefetch((void*)o); if(size>64||d<=SLOT||d==SLOTS) __builtin_prefetch((void*)(o+64)); } idle=0; } else idle++;
    u64 x=ring[k&15]; ring[k&15]=o;
    if(d==B&&x){ x=table[x-1]; __builtin_prefetch((void*)x); if(size>64) __builtin_prefetch((void*)(x+64)); }
    if(d==NOW&&x){ if(seen(d,x)) x=0; else { live++; __builtin_prefetch((void*)W(x+16)); } }
    u64 y=two[k&15]; two[k&15]=x; k++;
    if(y){ if(d!=NOW){ if((d==SLOT||d==SLOTS)&&nvals(y)>4) __builtin_prefetch((void*)W(y+16)); if(seen(d,y)) continue; live++; if(d>=STICKY) W(y)&=~LISTED; livebytes+=bytes(y); } children(d,y); } }
  return live; }
static u64 oldmove(int d, u64 o){ u64 n=bytes(o), t; { u64 s=since; since=0; t=bump(d,n); since+=s; } for(u64 i=0;i<n;i+=8) W(t+i)=W(o+i); W(t)&=~LISTED; setmark(t,n); copied++; livebytes+=n; return t; }
#define NEW(a) ((a)-nur < nurend-nur)
ALWAYS void scan(int d, u64 o){ u64 n=nvals(o); for(u64 i=0;i<n;i++){ u64 p=val(d,o,i); if((u8)W(p)!=OBJ) continue; u64 r=W(p+8);
    if(d==B){ u64 a=table[r]; if(NEW(a)){ table[r]=a=oldmove(d,a); stack[sp++]=a; } }
    else if(NEW(r)){ if(W(r)&MOVED){ W(p+8)=W(r+8); continue; } u64 a=oldmove(d,r); W(r)|=MOVED; W(r+8)=a; W(p+8)=a; stack[sp++]=a; } } }
static void rootsto(void){ for(u64 i=0;i<nroots;i++) stack[sp++]=roots[i]; if(prev!=~0ull) stack[sp++]=prev; }
static int nurseryroots;
ALWAYS void collect1(int d){
  double t=now(); u64 live;
  if(d==NOW||d==A){ majors++; if(swept<sweepend){ sweep(d,swept,sweepend); swept=sweepend; } rootsto(); live=mark(d);
    if(lazy){ swept=0; sweepend=cnt; } else sweep(d,0,cnt);
    allocs=0; threshold=live*2<200000?200000:live*2; }
  else if(d==FULL||d==SLOT){ majors++; for(u64 b=0;b<blocks;b++){ memset((void*)(base+b*BLOCK),0,256); W(base+b*BLOCK)=0xffffffff; } livebytes=0; rootsto(); mark(d); block=-1; word=32; since=0; budget=livebytes*2<(24u<<20)?(24u<<20):livebytes*2; }
  else if(d==STICKY||d==STICKYN||d==SLOTS){
    if(livebytes>limit){ majors++; for(u64 b=0;b<blocks;b++){ memset((void*)(base+b*BLOCK),0,256); W(base+b*BLOCK)=0xffffffff; } livebytes=0; nrem=0; rootsto(); mark(d); limit=livebytes*2<(32u<<20)?(32u<<20):livebytes*2; start=0; block=-1; }
    else { minors++; if(nurseryroots) rootsto(); else if(prev!=~0ull) stack[sp++]=prev; for(u64 i=0;i<nrem;i++){ u64 o=at(d,rem[i]); if(marked(o)){ W(o)&=~LISTED; children(d,o); } } nrem=0; mark(d); block=start-1; }
    word=32; run=runend=0; since=0; }
  else { minors++;
    if(nurseryroots) for(u64 i=0;i<nroots;i++){ u64 r=roots[i], a=d==B?table[r]:r; if(NEW(a)){ if(d==C&&(W(a)&MOVED)){ roots[i]=W(a+8); continue; } u64 x=oldmove(d,a); if(d==B) table[r]=x; else { W(a)|=MOVED; W(a+8)=x; roots[i]=x; } stack[sp++]=x; } }
    if(prev!=~0ull){ u64 a=d==B?table[prev]:prev; if(NEW(a)){ if(d==C&&(W(a)&MOVED)) prev=W(a+8); else { u64 x=oldmove(d,a); if(d==B) table[prev]=x; else { W(a)|=MOVED; W(a+8)=x; prev=x; } stack[sp++]=x; } } }
    for(u64 i=0;i<nrem;i++){ u64 o=at(d,rem[i]); W(o)&=~LISTED; scan(d,o); } nrem=0;
    while(sp) scan(d,stack[--sp]);
    if(d==B){ for(u64 i=0;i<nmade;i++) if(NEW(table[made[i]])){ table[made[i]]=0; fre[nfre++]=made[i]; } nmade=0; }
    nurtop=nur;
    if(livebytes>limit){ majors++; livebytes=0;
      for(u64 b=0;b<blocks;b++){ memset((void*)(base+b*BLOCK),0,256); W(base+b*BLOCK)=0xffffffff; } rootsto(); mark(d); block=-1; word=32; run=runend=0;
      if(d==B) for(u64 i=0;i<cnt;i++){ u64 o=table[i]; if(o&&!marked(o)){ table[i]=0; fre[nfre++]=i; } }
      limit=livebytes*2<(32u<<20)?(32u<<20):livebytes*2; } }
  t=now()-t; gct+=t; if(t>longest) longest=t; }
#define EACH(X) switch(d){ case SLOT: X(SLOT); break; case SLOTS: X(SLOTS); break; case NOW: X(NOW); break; case A: X(A); break; case FULL: X(FULL); break; case STICKY: X(STICKY); break; case STICKYN: X(STICKYN); break; case B: X(B); break; case C: X(C); break; }
COLD static void collect(int d){
#define X(k) collect1(k)
  EACH(X)
#undef X
}
static u64 seed=88172645463325252ull; ALWAYS u64 rnd(void){ seed^=seed<<13; seed^=seed>>7; seed^=seed<<17; return seed; }
static u64 nh, holders8;
ALWAYS void pair(int d, u64 h, u64 f, int fresh){ prev=~0ull; u64 c=newobj(d,hdr,nv); for(u64 i=0;i<nv;i++) setnum(d,c,i,i); prev=c; u64 o=newobj(d,hdr,nv); for(u64 i=1;i<nv;i++) setnum(d,o,i,i); setref(d,o,0,prev); store(d,roots[h],f,o); prev=~0ull; }
ALWAYS double work(int d, u64 n, u64 every){ u64 left=every; double t=now();
  for(u64 i=0;i<n;i++){ if(--left==0){ left=every; u64 x=rnd()%holders8; pair(d,x>>3,x&7,0); i++; continue; } u64 o=newobj(d,hdr,nv); for(u64 k=0;k<nv;k++) setnum(d,o,k,i+k); }
  return (now()-t)/n; }
ALWAYS double visit(int d, u64 n){ u64 s=0; double t=now(); u64 x=1; for(u64 i=0;i<n;i++){ x=(x*2862933555777941757ull+3037000493ull); u64 o=at(d,roots[(x>>32)%nh]); u64 p=val(d,o,x>>20&7); o=at(d,W(p+8)); p=val(d,o,0); o=at(d,W(p+8)); s+=W(val(d,o,1)+8); } W(&seed)^=s; return (now()-t)/n; }
// Walks all that is reachable: every value has to be what was written.
ALWAYS u64 check(int d){ u64 bad=0; for(u64 i=0;i<nh;i++) for(u64 f=0;f<8;f++){ u64 p=val(d,at(d,roots[i]),f); if((u8)W(p)!=OBJ){ bad++; continue; } u64 o=at(d,W(p+8)); if((u8)W(o)!=1||nvals(o)!=nv){ bad++; continue; }
  for(u64 k=1;k<nv;k++) if(W(val(d,o,k)+8)!=k) bad++; p=val(d,o,0); if((u8)W(p)!=OBJ){ bad++; continue; } o=at(d,W(p+8)); if((u8)W(o)!=1){ bad++; continue; } for(u64 k=0;k<nv;k++) if(W(val(d,o,k)+8)!=k) bad++; } return bad; }
int main(int c, char**v){ if(getenv("LAZY")) lazy=atoi(getenv("LAZY")); if(getenv("CROWDED")) crowded=2048*atof(getenv("CROWDED"));
  const char*names[]={"now","a","slot","full","sticky","stickyn","slots","b","c"}; int d=0; while(strcmp(names[d],v[1])) d++;
  hdr=atoi(v[2]); nv=atoi(v[3]); double surv=atof(v[4])/100; u64 live=atoll(v[5]), old=atoll(v[6]), N=atof(v[7]), young=atof(v[8])*1024*1024;
  size=hdr+nv*16; holders8=live/2/8*8; if(holders8<8) holders8=8; nh=holders8/8+old/16; 
  base=room(16ull<<30); base=(base+BLOCK-1)&~(BLOCK-1); u64 most=(live+old)*4+4000000; fre=(u32*)room(most*4); stack=(u64*)room(most*64); rem=(u64*)room(1ull<<30); table=(u64*)room(most*8); made=(u32*)room(1<<26); roots=(u64*)room(nh*8+64); 
  nur=room(young+4096); nurtop=nur; nurend=nur+young; threshold=200000; budget=d==FULL||d==SLOT?24u<<20:young; limit=1ull<<60; block=-1; word=32; prev=~0ull; nurseryroots=1;
#define X(k) for(u64 i=0;i<nh;i++){ roots[i]=newobj(k,hdr,8); nroots=i+1; for(u64 f=0;f<8;f++) setnum(k,roots[i],f,0); } for(u64 i=0;i<nh*8;i++) pair(k,i>>3,i&7,1);
  EACH(X)
#undef X
  if(d>=STICKY) collect(d); limit=livebytes*2<(32u<<20)?(32u<<20):livebytes*2; if(d>=STICKY) nurseryroots=0;
  u64 every=surv>0?(u64)(2/surv+.5)-1:~0ull; if(every<1) every=1; double best=0, w=0, vis=1e9;
#define X(k) work(k,N/4,every); minors=majors=copied=0; gct=longest=0; for(int r=0;r<4;r++){ best+=work(k,N/4,every)/4; } { double g=gct; for(int r=0;r<3;r++){ w=visit(k,1000000); if(w<vis) vis=w; } gct=g; } if(check(k)){ printf("WRONG VALUES in %s: %lu\n",v[1],check(k)); return 1; }
  EACH(X)
#undef X
  double mem=d==NOW||d==A?cnt*(d==NOW?152+80:128+4.):blocks*(double)BLOCK; if(d==B) mem=0; 
  { char l[256]; FILE*f=fopen("/proc/self/status","r"); while(fgets(l,256,f)) if(!strncmp(l,"VmRSS",5)) mem=atof(l+6)*1024; }
  printf("%-8s h%-2lu v%lu s%-5s live %-7lu old %-8lu y%-5s %6.1f ns  gc %5.1f ns  longest %7.2f ms  small %5lu full %4lu  %5.0f MB  visit %5.1f ns\n",v[1],hdr,nv,v[4],live,old,v[8],best,gct/N,longest/1e6,minors,majors,mem/1048576,vis); }
