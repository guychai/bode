'use strict';
// Which values Intl.PluralRules and Intl.RelativeTimeFormat take, in which order they complain, and what is near enough to be "tomorrow". Compared with Node.
const t = (f)=>{try{return JSON.stringify(f())}catch(e){return e.name+': '+e.message}};
const p = new Intl.PluralRules('en',{type:'ordinal'}),r=new Intl.RelativeTimeFormat('en',{numeric:'auto'}),log=[];
const o=(n,v)=>({valueOf(){log.push(n);return v},toString(){log.push(n+'s');return 'day'}});
for (const v of ['2','x',null,undefined,Symbol('a'),{},[3],o('a',2),true,'0x10',' 3 ','1_0',NaN,Infinity]) console.log(typeof v,t(()=>p.select(v)),t(()=>p.selectRange(v,2)),t(()=>p.selectRange(1,v)),t(()=>r.format(v,'day')),t(()=>r.formatToParts(v,'day').length));
for (const v of [5n, o('b', 2n)]) console.log(t(() => r.format(v, 'day')), t(() => r.formatToParts(v, 'day')));
console.log(t(()=>p.select()),t(()=>r.format(1n,'x')),t(()=>r.format(NaN,'x')),t(()=>r.format(o('v',1),o('u',1))),t(()=>r.format(o('v',1),Symbol('s'))),log.join());
for(const l of ['en','de','ja','es'])for(const u of ['day','hour','quarter']){const f=new Intl.RelativeTimeFormat(l,{numeric:'auto'});console.log(l,u,[0,.004,.005,.0049999,.01,-.004,-.005,.994,.995,1.004,1.005,1.0051,-1.004,-1.006,1.994,1.996,2.004,2.006,-1.995,-2.0049,-2.006,2.2,3,-3].map(v=>f.format(v,u)).join('|'))}
// halves go to the even digit, unlike in numbers
for (const l of ['en', 'pl']) { const f = new Intl.RelativeTimeFormat(l); console.log([82.0945, -171.4625, 1.0005, 1.0015, 1e15, 12345.5].map((v) => f.format(v, 'minute')).join('|')); }
// the Emirates have words of their own for this year; French has a word for exactly one thousand
console.log([-1, 0, 1].map((v) => ['ar', 'ar-AE'].map((l) => new Intl.RelativeTimeFormat(l, { numeric: 'auto' }).format(v, 'year')).join('|')).join('|'));
{ const f = new Intl.NumberFormat('fr', { notation: 'compact', compactDisplay: 'long' }); console.log([1000, -1000, 1040, 1100, 1e6].map((v) => f.format(v)).join('|')); }
