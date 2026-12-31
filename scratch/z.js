const z=require('zlib'); let q=0; const out={}; const N=+(process.env.N||3000);
function t(name,f){ let best=1e9; for(let r=0;r<7;r++){const s=process.hrtime.bigint(); for(let i=0;i<N;i++) q+=f().length??0; best=Math.min(best,Number(process.hrtime.bigint()-s)/N);} out[name]=+best.toFixed(1); }
const b=Buffer.from('hello hello hello 1234567'), big=Buffer.from('some words, again words. '.repeat(40)), noise=require('crypto').randomBytes(1000);
for (const [n,x] of [['25',b],['1000',big],['noise',noise]]) for (const [p,u] of [['deflateRawSync','inflateRawSync'],['deflateSync','inflateSync'],['gzipSync','gunzipSync']]) { const c=z[p](x); t(p+' '+n,()=>z[p](x)); t(u+' '+n,()=>z[u](c)); t(u+'{} '+n,()=>z[u](c,{})); }
t('crc32 25',()=>[z.crc32(b)]); t('crc32 1000',()=>[z.crc32(big)]);
console.log(JSON.stringify(out));
