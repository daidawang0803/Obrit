import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {digest} from './plans.js';
import {Journal} from './store.js';
import {embed,embeddingModel,dimensions} from './cloud.js';
import {rank} from './memory.js';

const holdout=process.argv.includes('--holdout');
const final=process.argv.includes('--final');
const raw=readFileSync(final?'docs/recall-final.json':holdout?'docs/recall-100.json':'docs/recall-240.json','utf8').replace(/\r\n/g,'\n');
const hash=digest(raw);
assert.equal(hash,final?'fd4fd7bdd323bcb4c5c5d5a24b5ba17f3c587b5489a69f9762113ad143a49bce':holdout?'ea8774c261d518dfea9c55db2a6344b615104d4c06166bcfcd2a2605369e6e6a':'c140fef9d117c529ee89aa3b8f0d4cb9d28a0d30fa21dd1be0661f202821be19');
type Sample={label:string;q:string;prev?:string;expected:string[]};
const {profiles,cases}=JSON.parse(raw) as {profiles:Record<string,string>[];cases:Sample[]};
assert.equal(new Set(cases.map(x=>x.q)).size,final||holdout?100:240);
for(const row of cases)assert.ok(row.expected.every(k=>profiles.every(p=>Object.hasOwn(p,k))));
const live=process.argv.includes('--live-synthetic');
const replay=process.argv.includes('--replay');
const dense=live||replay;
const texts=[...new Set([...cases.map(x=>x.q),...profiles.flatMap(p=>Object.entries(p).filter(([name])=>name!=='性别').map(([name,val])=>name+' · '+val))])];
const root='.runtime/recall-'+hash.slice(0,10);
mkdirSync(root,{recursive:true});
const vectors=new Map<string,number[]>();
let tokens=0,units=0,requests=0;
if(dense){
 const ledger=live?new Journal('.obrit/journal.db'):null;
 let next=0;
 async function worker(){
   while(next<texts.length){
     const start=next;next+=10;
     const batch=texts.slice(start,start+10);
     const path=root+'/'+digest(JSON.stringify([embeddingModel,dimensions,batch]))+'.json';
     let result:{vectors:number[][];tokens:number;units:number};
     if(existsSync(path))result=JSON.parse(readFileSync(path,'utf8'));
     else{
       if(!ledger)throw Error('未找到合成向量缓存');
       result=await embed(ledger,batch,AbortSignal.timeout(30000));
       requests++;
       writeFileSync(path,JSON.stringify(result));
     }
     assert.equal(result.vectors.length,batch.length);
     tokens+=result.tokens;units+=result.units;
     batch.forEach((s,i)=>vectors.set(s,result.vectors[i]));
   }
 }
 try{
   const jobs=await Promise.allSettled([worker(),worker(),worker()]);
   for(const job of jobs)if(job.status==='rejected')throw job.reason;
 }finally{ledger?.close();}
 console.log({texts:texts.length,requests,tokens,units,cny:units/1e7});
}
const date='2026-12-14';
const results=[];
for(const [profile,values] of profiles.entries()){
 const db=new Journal();
 try{
   for(const [key,value] of Object.entries(values))db.remember(key,value);
   const active=db.memories.active(date);
   for(const [i,sample] of cases.entries()){
     const {q,prev}=sample,thread='case-'+i;
     if(prev)db.record(thread,prev,'已查询');
     const keyword=rank(q,active).map(x=>x.name);
     const local=db.builder.build(thread,q,date,true).facts.map(x=>x.name);
     let qwen:string[]|undefined;
     if(dense){
       const hits=await db.manager.semantic(thread,q,date,async input=>({
         vectors:input.map(x=>{const v=vectors.get(x);assert.ok(v);return v;}),tokens:0,units:0}));
       qwen=db.builder.build(thread,q,date,true,hits.dense).facts.map(x=>x.name);
     }
     results.push({profile:profile+1,id:i+1,...sample,keyword,local,qwen});
   }
 }finally{db.close();}
}
const metrics=[];
for(const category of ['全部',...new Set(cases.map(s=>s.label))]){
 const subset=results.filter(x=>category==='全部'||x.label===category);
 for(const method of ['keyword','local','qwen'] as const){
   if(method==='qwen'&&!dense)continue;
   let tp=0,fp=0,fn=0,exact=0,negative=0,falseAlarm=0,positiveExact=0,positiveExtra=0;
   for(const x of subset){
     const got=x[method]!,keys=x.expected;
     const correct=got.filter(k=>keys.includes(k)).length;
     tp+=correct;fp+=got.length-correct;fn+=keys.length-correct;
     if(!keys.length){negative++;if(got.length)falseAlarm++;}
     else if(got.length>correct)positiveExtra++;
     if(got.length===keys.length&&correct===keys.length){exact++;if(keys.length)positiveExact++;}
   }
   metrics.push({category,method,n:subset.length,tp,fp,fn,exact,negative,falseAlarm,positiveExact,positiveExtra});
 }
}
console.table(metrics);
writeFileSync(root+'-v2'+(dense?'-live':'-local')+'.json',JSON.stringify({hash,embeddingModel,dimensions,tokens,units,metrics,results},null,2));
