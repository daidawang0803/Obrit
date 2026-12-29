import {readFileSync,writeFileSync} from 'node:fs';
import {digest} from './plans.js';
import assert from 'node:assert/strict';

const dataset=process.argv.includes('--final')?'final':process.argv.includes('--holdout')?'100':'240';
const n=dataset==='240'?240:100;
const hash=digest(readFileSync('docs/recall-'+dataset+'.json','utf8').replace(/\r\n/g,'\n'));
type Method='keyword'|'local'|'qwen';
type Row={profile:number;id:number;label:string;q:string;prev?:string;expected:string[]}&Record<Method,string[]>;
const {results,hash:found}=JSON.parse(readFileSync('.runtime/recall-'+hash.slice(0,10)+'-v2-live.json','utf8')) as {results:Row[];hash:string};
assert.equal(found,hash);
assert.equal(results.length,n*3);
const methods:Method[]=['keyword','local','qwen'];
const labels=['旧关键词','本地混合','混合加千问'];
const csv=[['题号','档案','题型','上轮提问','本轮问题','预期字段','方法','命中字段','遗漏字段','额外字段','完全匹配']];
const groups=Array.from({length:n},(_,i)=>results.filter(r=>r.id===i+1));
const scores=groups.map(group=>{
 assert.equal(group.length,3);
 return methods.map((method,i)=>{
   let hits=0,got=0,want=0,exact=0,falseAlarm=0,negative=0;
   for(const row of group){
     const keys=row.expected,output=row[method];
     const match=output.filter(f=>keys.includes(f));
     const miss=keys.filter(f=>!output.includes(f));
     const extras=output.filter(f=>!keys.includes(f));
     const ok=miss.length+extras.length===0;
     hits+=match.length;want+=keys.length;got+=output.length;exact+=Number(ok);
     if(!keys.length){negative++;falseAlarm+=Number(!ok);}
     csv.push([String(row.id),String(row.profile),row.label,row.prev??'',row.q,keys.join('、'),labels[i],match.join('、'),miss.join('、'),extras.join('、'),ok?'是':'否']);
   }
   return [hits,got,want,exact,falseAlarm,negative];
 });
});
const output=csv.map(r=>r.map(s=>'"'+s.replaceAll('"','""')+'"').join(',')).join('\r\n');
writeFileSync('Obrit-recall-'+dataset+'-v2.csv','\uFEFF'+output+'\r\n');
let seed=20261214;
function pick(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}
const dist=Array.from({length:4},()=>[] as number[]);
for(let b=0;b<5000;b++){
 const total=methods.map(()=>Array(6).fill(0) as number[]);
 for(let i=0;i<groups.length;i++){
   const draw=scores[Math.floor(pick()*groups.length)];
   draw.forEach((values,m)=>values.forEach((v,j)=>total[m][j]+=v));
 }
 const stats=total.map(([hits,got,want,exact,wrong,neg])=>[hits/want,hits/got,exact/results.length,wrong/neg]);
 dist.forEach((d,i)=>d.push(100*(stats[2][i]-stats[1][i])));
}
console.log('paired clustered bootstrap, Qwen minus local (pp)',dist.map(d=>{
 d.sort((a,b)=>a-b);return [d[125].toFixed(2),d[4874].toFixed(2)];
}));
for(const method of methods){
 const bad=results.filter(x=>!x.expected.length&&x[method].length);
 const misses=results.filter(x=>x.expected.some(k=>!x[method].includes(k)));
 console.log(method,'negative examples',bad.slice(0,2).map(x=>[x.q,x[method]]),'misses',misses.slice(0,2).map(x=>[x.q,x[method]]));
}
console.log('Qwen only wins',results.filter(r=>r.expected.some(k=>!r.local.includes(k)&&r.qwen.includes(k))).slice(0,4).map(r=>[r.q,r.expected,r.qwen]));
console.log('Qwen extra alone',results.filter(r=>r.qwen.some(k=>!r.expected.includes(k)&&!r.local.includes(k))).slice(0,4).map(r=>[r.q,r.expected,r.qwen]));
