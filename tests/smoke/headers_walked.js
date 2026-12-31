'use strict';
// How Headers and FormData go through their entries: with a changed `next` or iterator, and while the list changes. Then
// what each class says to being cloned and moved, and how names and values are checked. The text is Node's.
const h=new Headers({a:'1',b:'2'}), f=new FormData(); f.append('x','y');
const P=Object.getPrototypeOf(h.entries()), was=P.next, F=Object.getPrototypeOf(f.entries()); 
P.next=function(){return {done:true}}; const s=[]; h.forEach((v,k)=>s.push(k,v)); console.log(s.join(), [...h].length); P.next=was;
const usual=[Headers.prototype[Symbol.iterator],Headers.prototype.entries]; Headers.prototype[Symbol.iterator]=function*(){}; Headers.prototype.entries=function*(){}; h.forEach((v,k)=>s.push(k,v)); console.log(s.join());
const nextOfForm=F.next, iteratorOfForm=FormData.prototype[Symbol.iterator]; F.next=()=>({done:true}); f.forEach((v,k)=>s.push(k,v)); FormData.prototype[Symbol.iterator]=function*(){}; f.forEach((v,k)=>s.push(k,v)); console.log(s.join());
F.next=nextOfForm; FormData.prototype[Symbol.iterator]=iteratorOfForm; const g=new FormData(); g.append('a','1'); g.append('b','2'); const t=[]; g.forEach((v,k)=>{t.push(k); if(k==='a') g.delete('b'); }); console.log(t.join()); const q=new Headers({a:'1',c:'2'}); const r=[]; q.forEach((v,k)=>{r.push(k); if(k==='a') q.append('b','x'); if(r.length<9&&k==='c') q.append('d'+r.length,'1');}); console.log(r.join());
try { h.forEach(); } catch(e) { console.log(e.message) } try { h.forEach({}); } catch(e) { console.log(e.message) } 
const p=(f)=>{try{const v=f();return typeof v==='string'?v:JSON.stringify(v)}catch(e){return e.name+': '+e.message}};
const H=()=>new Headers({b:'2',a:' 1\t','Set-Cookie':'x'});
Headers.prototype[Symbol.iterator]=usual[0]; Headers.prototype.entries=usual[1];
const it=H().entries(), P2=Object.getPrototypeOf(it);
console.log(p(()=>Object.getOwnPropertyNames(P2).join()), p(()=>JSON.stringify(Object.getOwnPropertyDescriptor(P2,'next'))), P2[Symbol.toStringTag], Object.prototype.toString.call(it), p(()=>P2.next.call({})), p(()=>P2.next.call(null)), P2.next.name, P2.next.length, Object.getPrototypeOf(P2)===Object.getPrototypeOf(Object.getPrototypeOf([].values())), p(()=>[...it]), p(()=>it.next()));
const h2=H(); const seen=[]; h2.forEach(function(v,k,o){seen.push(k,v,o===h2,this===5||typeof this); if(k==='a')h2.append('c','3'); if(k==='b')h2.delete('c');},5); console.log(seen.join());
console.log(p(()=>new Headers({'a b':'1'})), p(()=>new Headers({a:'\u0100'})), p(()=>new Headers({a:'x\ny'})), p(()=>new Headers({'\u0100':'1'})), p(()=>new Headers({[Symbol('s')]:'1'})), p(()=>new Headers({a:Symbol('s')})), p(()=>new Headers({a:5,b:null}).get('b')), p(()=>new Headers({a:' '}).get('a')), p(()=>new Headers({a:''}).get('a')), p(()=>new Headers({a:'x\0'})),p(()=>new Headers({a:'x\ty'}).get('a')),p(()=>new Headers({a:'\r\n x \n'}).get('a')), p(()=>new Headers({'':'x'})));
const e=H(); console.log(p(()=>e.append('q ','1')), p(()=>e.append('q')), p(()=>e.set('q','\u0100')), p(()=>e.get('q q')), p(()=>e.has('\u0100')), p(()=>e.set('q',' z ')), p(()=>e.get('Q')), p(()=>[...e]), p(()=>e.getSetCookie()));
const own=H(); own[Symbol.iterator]=function*(){yield ['x','y']}; const s2=[]; own.forEach((v,k)=>s2.push(k,v)); console.log(s2.join());
const f2=new FormData(); f2.append('a','1'); f2.append('a','2'); f2.forEach((v,k)=>console.log(k,v)); console.log([...f2.keys()].join(), Object.prototype.toString.call(f2.values()));
for (const o of [new Headers(), new FormData(), new Request('http://a/'), new Response(), new ReadableStream(), new WritableStream(), new TransformStream(), new URL('http://a/')]) { console.log(p(()=>structuredClone(o)), p(()=>structuredClone({o:[o]})), p(()=>Object.prototype.toString.call(structuredClone(o,{transfer:[o]})))); }
class Sub extends Headers {} console.log(p(()=>structuredClone(new Sub({a:'1'}))));
