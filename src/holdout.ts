import {readFileSync} from 'node:fs';
import {Journal} from './store.js';
import {digest} from './plans.js';
import {quiet,priority,defaults} from './reminders.js';
import assert from 'node:assert/strict';
const cases=JSON.parse(readFileSync('docs/holdout.json','utf8').replace(/^\uFEFF/,'')) as {
 memory:[string,string,string,string|null,boolean,string|null][];
 alerts:[number,boolean,number,string,boolean,boolean][];
 asOf:string;
};
assert.equal(digest(JSON.stringify(cases)),'6aef5897508136154ca17dc1e2120e21c39cf6da1b89a0c677a3ccc8b46a5d0f');
const start=performance.now();
const journal=new Journal();
try{
  const naive:string[]=[],versioned:string[]=[];
  for(const [name,old,value,expires,deleted,expected] of cases.memory){
    journal.remember(name,old);
    journal.memories.save({name,value,kind:'偏好'},expires);
    if(deleted)journal.forget(name);
    if(value!==expected)naive.push(name);
    if((journal.memories.active(cases.asOf).find(f=>f.name===name)?.value??null)!==expected)versioned.push(name);
  }
  console.log('记忆样本',cases.memory.length,'最后提及值错误',naive,'版本化错误',versioned);
  assert.equal(versioned.length,0);
  for(const adaptive of [false,true]){
    const extra:number[]=[],miss:number[]=[];
    cases.alerts.forEach(([days,important,deferred,time,muted,expected],i)=>{
      const shown=!muted&&!quiet(time,defaults)&&days<=1&&(!adaptive||priority(days,important,deferred).highlight);
      if(shown&&!expected)extra.push(i+1);
      if(!shown&&expected)miss.push(i+1);
    });
    console.log(adaptive?'分级':'固定日期',{n:cases.alerts.length,extra,miss});
  }
  console.log('离线回放毫秒',Math.round(performance.now()-start),'云端调用 0，费用 0');
}finally{journal.close();}
