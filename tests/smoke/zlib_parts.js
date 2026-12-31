// What follows a gzip stream: gzip again, and for unzip also what zlib makes. The output is that of Node.
'use strict';
const z=require('zlib');const g=z.gzipSync('one '),d=z.deflateSync('two '),r=z.deflateRawSync('raw');
const t=(n,f)=>{let r;try{r=f().toString()}catch(e){r=e.code+' '+e.message}console.log(n,JSON.stringify(r))};
for(const f of ['unzipSync','gunzipSync']){t(f+' g+d',()=>z[f](Buffer.concat([g,d])));t(f+' g+g+d+g',()=>z[f](Buffer.concat([g,g,d,g])));t(f+' d+g',()=>z[f](Buffer.concat([d,g])));t(f+' d+d',()=>z[f](Buffer.concat([d,d])));t(f+' g+5f8b',()=>z[f](Buffer.concat([g,Buffer.from([0x5f,0x8b,8,0])])));t(f+' g+0+d',()=>z[f](Buffer.concat([g,Buffer.from([0]),d])));t(f+' g+78',()=>z[f](Buffer.concat([g,Buffer.from([0x78])])));t(f+' g+1f',()=>z[f](Buffer.concat([g,Buffer.from([0x1f])])));t(f+' g+9800',()=>z[f](Buffer.concat([g,Buffer.from([0x98,0x0a])])))}
const u=z.createUnzip(),o=[];u.on('data',(b)=>o.push(b)).on('end',()=>console.log('stream',Buffer.concat(o).toString())).on('error',(e)=>console.log('stream',e.message));for(const b of Buffer.concat([g,d,g]))u.write(Buffer.of(b));u.end();
const dict=Buffer.from('two two dictionary');t('dict',()=>z.unzipSync(Buffer.concat([g,z.deflateSync('two dictionary',{dictionary:dict})]),{dictionary:dict}));t('dict2',()=>z.unzipSync(Buffer.concat([g,z.deflateSync('two dictionary',{dictionary:dict})])));
