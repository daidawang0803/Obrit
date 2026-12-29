import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {Journal,today} from './store.js';
import {coordinate,type Runner} from './team.js';
import {template} from './plans.js';
import {Budget,span,fallback,modelCall} from './trace.js';
import {EmbeddingGuard,bounded,delayMs,httpStatus,parseObject,permittedTool} from './resilience.js';
import {Executor} from './mcp.js';
import {chatTeam} from './chat-team.js';

const signal=new AbortController().signal;
const nothing=async()=>{};
const target={title:'合成规划',date:today(),due:null};
const normal=(role:string)=>role==='Supervisor'?{memory:false,focus:'检查依赖'}:
  role==='Planner'?{tasks:template('合成规划')}:{pass:true,pick:1,note:'可验收'};
const run=(db:Journal,fn:Runner,s=signal)=>db.traces.run('team',()=>coordinate(db,target,[],true,s,()=>{},fn));
const latest=(db:Journal)=>db.traces.recent()[0].nodes;

test('Synthetic loopback HTTP 429 → 503 → 200, bounded retries and jitter',async()=>{
  const codes=[429,503,200];
  const server=createServer((_req,res)=>{res.writeHead(codes.shift()!);res.end();});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const db=new Journal();
  try{
    const addr=server.address();
    assert.ok(addr&&typeof addr==='object');
    const pause:number[]=[];
    const guard=new EmbeddingGuard(Date.now,async i=>{pause.push(i);});
    await db.traces.run('cloud',()=>span('Memory','请求向量',()=>guard.request(signal,async s=>{
      const res=await fetch('http://127.0.0.1:'+addr.port,{signal:s});
      await res.text();httpStatus(res.status);
    })));
    assert.deepEqual(codes,[]);
    assert.deepEqual(pause,[0,1]);
    assert.equal(latest(db)[1].retry,2);
    assert.equal(delayMs(0,()=>0),100);
    assert.equal(delayMs(1,()=>.99),299);
  }finally{server.close();db.close();}
});

test('Circuit opens at four upstream failures, falls back locally and permits a probe after cooldown',async()=>{
  let now=1,calls=0;
  const guard=new EmbeddingGuard(()=>now,nothing);
  const reject=async()=>{calls++;httpStatus(502);};
  await assert.rejects(guard.request(signal,reject),/http5xx/);
  await assert.rejects(guard.request(signal,reject),/http5xx/);
  const db=new Journal();
  try{
    await db.traces.run('cloud',async()=>{
      try{await guard.request(signal,reject);assert.fail();}
      catch(e){assert.match(String(e),/circuit/);fallback(e,'本地检索');}
    });
    assert.equal(latest(db)[0].state,'fallback');
    assert.equal(calls,4);
    now+=30001;
    assert.equal(await guard.request(signal,async()=>42),42);
    await assert.rejects(guard.request(signal,async()=>httpStatus(403)),/denied/);
  }finally{db.close();}
});

test('Synthetic model timeout waits for abort cleanup, records timeout and no private error text',async()=>{
  const db=new Journal();
  let cleaned=false;
  try{
    await assert.rejects(db.traces.run('team',()=>bounded(signal,10,async s=>{
      try{await sleep(500,undefined,{signal:s});}finally{cleaned=true;}
    })),{name:'TimeoutError'});
    assert.ok(cleaned);assert.equal(latest(db)[0].error,'timeout');
    await assert.rejects(db.traces.run('cloud',async()=>{throw Error('sk-synthetic-private');}));
    assert.doesNotMatch(JSON.stringify(db.traces.recent()),/sk-|private/);
  }finally{db.close();}
});

test('Invalid model JSON and tool names cannot enter execution',async()=>{
  assert.throws(()=>parseObject('{oops'),/invalid_json/);
  assert.throws(()=>parseObject('[]'),/invalid_json/);
  assert.throws(()=>permittedTool('delete_everything',true),/invalid_tool/);
  assert.throws(()=>permittedTool('read_journal',false),/invalid_tool/);
  const db=new Journal();
  try{
    await assert.rejects(run(db,async()=>({object:parseObject('{bad'),units:0})),/invalid_json/);
    assert.equal(latest(db)[0].error,'invalid_json');
    const x=new Executor(['get_run'],signal);
    await assert.rejects(db.traces.run('ask',()=>x.execute({key:'k',tool:'private_unknown' as 'get_run',requires:[],args:{}})),/denied/);
    assert.equal(latest(db)[1].tool,'');
    await assert.rejects(db.traces.run('ask',()=>x.execute({key:'k',tool:'get_run',requires:[],args:{run:'private_unknown'}})),/invalid_args/);
    assert.doesNotMatch(JSON.stringify(db.traces.recent()),/private_unknown/);
    assert.deepEqual(x.events,[]);
  }finally{db.close();}
});

test('Thrown Planner A still allows B, siblings overlap and Reviewer starts after both',async()=>{
  const db=new Journal();
  let active=0,peak=0;
  try{
    const result=await run(db,async(role,input)=>{
      if(role==='Planner'){
        peak=Math.max(peak,++active);
        await sleep(15);active--;
        if(JSON.parse(input).strategy==='时间优先')throw Error('synthetic-private-failure');
      }
      if(role==='Reviewer'){assert.equal(active,0);assert.ok(JSON.parse(input).tasks);}
      return {object:normal(role),units:0};
    });
    assert.equal(peak,2);
    assert.equal(result.specs.length,3);
    const nodes=latest(db);
    const lanes=nodes.filter(n=>n.action.endsWith('优先'));
    assert.equal(lanes.length,2);assert.equal(lanes[0].parent,lanes[1].parent);
    assert.ok(lanes[0].end!>lanes[1].start);
    assert.ok(nodes.find(n=>n.agent==='Reviewer')!.start>=Math.max(...lanes.map(l=>l.end!)));
    assert.equal(lanes[0].state,'failed');
    assert.equal(nodes[1].state,'fallback');
    assert.doesNotMatch(JSON.stringify(nodes),/synthetic-private|合成规划/);
  }finally{db.close();}
});

test('Both Planners fail, no review, no write. Budget errors cannot be bypassed by sibling success',async()=>{
  for(const both of [true,false]){
    const db=new Journal();
    let reviews=0;
    try{
      await assert.rejects(run(db,async(role,input)=>{
        if(role==='Reviewer')reviews++;
        if(role==='Planner'&&(both||JSON.parse(input).strategy==='时间优先'))throw Error(both?'failed':'budget');
        return {object:normal(role),units:0};
      }),both?/failed/:/budget/);
      assert.equal(latest(db)[0].state,'failed');
      assert.equal(reviews,0);assert.equal(db.history().length,0);
    }finally{db.close();}
  }
});

test('Persistent reviewer rejection stops at the second review',async()=>{
  const db=new Journal();
  try{
    const out=await run(db,async role=>({object:role==='Reviewer'?{pass:false,note:'缺少材料',pick:1}:normal(role),units:0}));
    assert.equal(out.specs.length,0);assert.equal(latest(db)[0].error,'rejected');
    assert.equal(latest(db).filter(n=>n.agent==='Reviewer').length,2);
  }finally{db.close();}
});

test('Task token and cost reservations shared across branches, settlement once, separate global cap',async()=>{
  const db=new Journal();
  try{
    await db.traces.run('team',async()=>{
      const a=db.reserve('qwen-plus',2000000,5000000,70000);
      assert.throws(()=>db.reserve('qwen-plus',1100000,5000000,1),/budget/);
      assert.throws(()=>db.reserve('qwen-plus',100,5000000,51000),/token_budget/);
      db.settle(a,8,2,500);db.settle(a,100,100,5000);
      await span('Planner','时间优先',async()=>{db.reserve('qwen-plus',100,5000000,60000);});
      await span('Planner','风险优先',async()=>{assert.throws(()=>db.reserve('qwen-plus',1,5000000,60000),/token_budget/);});
    });
    const nodes=latest(db);
    assert.deepEqual([nodes[0].sent,nodes[0].received,nodes[0].units,nodes[1].pending],[8,2,500,100]);
    assert.throws(()=>db.reserve('qwen-plus',1,600),/budget/);
    const b=new Budget(10,10);b.hold(1,6,6,'test');assert.throws(()=>b.check(6,1),/token_budget/);
  }finally{db.close();}
});

test('Cancellation persists cancelled spans and releases both simulated planners before return',async()=>{
  const db=new Journal(),cancel=new AbortController();
  let started=0,finished=0;
  try{
    await assert.rejects(run(db,async(role,_input,s)=>{
      if(role==='Planner'){
        if(++started===2)cancel.abort();
        try{await sleep(100,undefined,{signal:s});}finally{finished++;}
      }
      return {object:normal(role),units:0};
    },cancel.signal),{name:'AbortError'});
    assert.equal(finished,2);
    assert.equal(latest(db)[0].state,'cancelled');
    assert.ok(latest(db).every(n=>n.end!==null));
  }finally{db.close();}
});

test('Changed memory invalidates the request and its trace cannot expose old or new values',async()=>{
  const db=new Journal();
  try{
    db.remember('求职城市','武汉');
    const request={thread:'synthetic',question:'结合我的求职城市，制定两周实习投递计划',share:true,cloud:true};
    await assert.rejects(db.traces.run('cloud',()=>chatTeam(db,request,signal,undefined,async role=>{
      db.remember('求职城市','西安');return {object:normal(role),units:0};
    })),/记忆已变化/);
    assert.equal(latest(db)[0].error,'memory_changed');
    assert.doesNotMatch(JSON.stringify(latest(db)),/武汉|西安|求职城市|投递计划/);
    assert.equal(db.history().length,0);
  }finally{db.close();}
});

test('Trace history bounded, unique IDs and parent linkage survive parallel requests',async()=>{
  const db=new Journal();
  try{
    await Promise.all(['A','B'].map(()=>db.traces.run('ask',()=>span('Chat','保存对话',async()=>sleep(2)))));
    const traces=db.traces.recent();
    assert.notEqual(traces[0].id,traces[1].id);
    for(const t of traces)assert.equal(t.nodes[1].parent,t.nodes[0].id);
    for(let i=0;i<101;i++)await db.traces.run('ask',nothing);
    assert.equal(db.traces.recent().length,100);
  }finally{db.close();}
});

test('Separate model rounds link to the same chat without counting settled costs twice',async()=>{
  const db=new Journal();
  try{
    await db.traces.run('cloud',async()=>{
      for(let i=0;i<2;i++){
        const turn=modelCall('qwen-plus');
        const ticket=turn.run(()=>db.reserve('qwen-plus',100,1000));
        db.settle(ticket,2,1,36);
        turn.end();
      }
    });
    const nodes=latest(db);
    assert.equal(nodes.length,3);
    assert.equal(nodes.reduce((v,n)=>v+n.units,0),72);
    assert.equal(nodes[1].parent,nodes[0].id);
    assert.equal(nodes[1].pending,0);
    assert.ok(nodes[1].end!<=nodes[2].start);
  }finally{db.close();}
});
