import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {Journal,today} from './store.js';
import {rank} from './memory.js';
import {embed} from './cloud.js';
import {digest} from './plans.js';
import {retrieveFacts} from './retrieval.js';
const raw=readFileSync('docs/context-cases.json','utf8').replace(/\r\n/g,'\n');
assert.equal(digest(raw),'3db34078bf27fc5ccaf302a7240f980fb7dd7fe69bc631bc097b8c5828dfaf24');
const {facts,cases}=JSON.parse(raw) as {facts:Record<string,string>;cases:[string,string[]][]};
const unseen=readFileSync('docs/context-unseen.json','utf8').replace(/\r\n/g,'\n');
assert.equal(digest(unseen),'a93d95882e41d782e55f35b08545eea21ec46aafbd8fd335753e4f17d8cba5f8');
const extra=JSON.parse(unseen) as [string,string[]][];
const db=new Journal();
for(const [name,value] of Object.entries(facts))db.remember(name,value);
const active=db.memories.active(today());
const live=process.argv.includes('--live-synthetic');
const ledger=live?new Journal('.obrit/journal.db'):null;
try{
  let units=0,tokens=0,calls=0;
  const cache=new Map<string,number[]>();
  if(ledger){
    const texts=[...active.filter(f=>f.name!=='性别').map(f=>f.name+' · '+f.value),...[...cases,...extra].map(([q])=>q)];
    for(let i=0;i<texts.length;i+=10){
      const batch=texts.slice(i,i+10);
      const r=await embed(ledger,batch,AbortSignal.timeout(25000));
      units+=r.units;tokens+=r.tokens;calls++;
      batch.forEach((t,j)=>cache.set(t,r.vectors[j]));
    }
    console.log('真实千问嵌入，仅合成文本',{calls,tokens,cny:units/1e7});
  }
  for(const group of [cases,extra])for(const mode of ['关键词','混合',...(live?['混合+千问']:[])]){
    let hits=0,want=0,empty=0,extras=0,wrong=0,full=0;
    const failures:number[]=[];
    const start=performance.now();
    for(const [index,[q,expected]] of group.entries()){
      const dense=mode==='混合+千问'?(await db.manager.semantic('',q,today(),async inputs=>({
        vectors:inputs.map(t=>cache.get(t)!),units:0,tokens:0
      }))).dense:[];
      const got=mode==='关键词'?rank(q,active).map(f=>f.name):retrieveFacts(q,active,undefined,dense).map(f=>f.name);
      const matched=expected.filter(f=>got.includes(f)).length;
      hits+=matched;want+=expected.length;extras+=got.length-matched;
      if(!expected.length){empty++;if(got.length)wrong++;}
      if(matched===expected.length&&(expected.length||!got.length))full++;else failures.push(index+1);
    }
    console.log(group===cases?'开发':'保留',mode,{queries:group.length,hits,want,full,empty,wrong,extras,failures,ms:Math.round(performance.now()-start)});
  }
}finally{db.close();ledger?.close();}
