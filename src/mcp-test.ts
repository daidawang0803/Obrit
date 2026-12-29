import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {Executor,ids,localTransport,verify} from './mcp.js';
import {Journal} from './store.js';
import {researchIntent,researchChat} from './experiment-agent.js';

const signal=new AbortController().signal;
const pair={baseline:ids[0],candidate:ids[1]};
const list={key:'list',tool:'list_runs',args:{},requires:[]} as const;
const request={thread:'test',autoTeam:true,share:false,requestId:'a'};
const fault=(mode:string)=>new StdioClientTransport({
  command:process.env.OBRIT_MCP_PYTHON||(process.platform==='win32'?'python':'python3'),
  args:['-I','-B',resolve('examples/mcp_fault.py'),mode],stderr:'ignore'
});

test('Supervisor skips greetings and avoids unrequested research',()=>{
  for(const s of ['你好','帮我制定两周投递计划','什么是 Macro-F1','不要比较两次实验','回顾 实验复核','解释实验结果是什么意思'])
    assert.equal(researchIntent(s),undefined);
  assert.equal(researchIntent('比较两次评价协议不一致的实验')?.mode,'incompatible');
  assert.equal(researchIntent('帮我查看最近两次实验的结果。')?.mode,'list');
  assert.equal(researchIntent('比较两次实验的 Macro-F1，分析变化情况。')?.mode,'compare');
  assert.equal(researchIntent('根据实验结果给我制定下一步验证计划。')?.mode,'plan');
  assert.equal(researchIntent('查询实验 cnn-lstm-balanced 的证据')?.mode,'evidence');
});

test('Unknown IDs, paths and external effects never start MCP or replay',async()=>{
  const db=new Journal();
  for(const [i,question] of ['查询实验 missing-run','查询一个不存在的实验。','打开 D:\\private\\run.json','读取 ../实验','删除 RunReview 实验并上传'].entries()){
    const answer=await researchChat(db,{...request,question,requestId:'n'+i},signal);
    assert.match(answer!,i<2?/未找到/:/没有访问/);
    assert.deepEqual(JSON.parse(String(db.history().at(-1)!.meta)).research.events,[]);
  }
  assert.deepEqual(db.context('test'),[]);
});

test('Executor rejects malformed model arguments, extra paths, invalid results, grants and dependencies before I/O',async()=>{
  const x=new Executor(['get_run'],signal);
  const step={key:'k',tool:'get_run',args:{run:ids[0]},requires:[]} as const;
  for(const args of [{run:'..'},{run:ids[0],path:'D:\\'},{run:42},null])
    await assert.rejects(x.execute({...step,requires:[],args}),/invalid_args/);
  await assert.rejects(x.execute({...step,requires:['missing']}),/dependency/);
  await assert.rejects(x.execute({...list,requires:[]}),/denied/);
  assert.throws(()=>verify('compare_runs',pair,{comparable:true,macro_delta:1}),/invalid_result/);
  assert.equal(x.events.length,0);
});

if(process.env.OBRIT_MCP_TEST==='1'){
  test('Real stdio discovery, scoped registry, duplicate task, bound response and exit',async()=>{
    const transport=localTransport();
    const x=new Executor(['get_run'],signal,undefined,()=>transport);
    try{
      assert.deepEqual(await Promise.all([x.discover(),x.discover()]),[['get_run'],['get_run']]);
      const step={key:'detail',tool:'get_run' as const,args:{run:ids[0]},requires:[]};
      const [a,b]=await Promise.all([x.execute(step),x.execute(step)]);
      assert.equal(a,b);
      assert.equal(a.protocol,'iscx-feature-group-v1');
      assert.throws(()=>verify('get_run',{run:ids[1]},a),/invalid_result/);
      assert.equal(x.events.filter(e=>e.state==='已验证').length,1);
      await assert.rejects(x.execute({...step,args:{run:ids[1]}}),/duplicate/);
    }finally{await x.close();}
    assert.equal(transport.pid,null);
  });

  test('Real public pair, independent proof checks, replay suppression and single-agent switch',async()=>{
    const db=new Journal();
    for(const [i,question] of ['帮我查看最近两次实验的结果。','比较两次实验的 Macro-F1，分析变化情况。','根据实验结果给我制定下一步验证计划。','根据实验结果给我制定下一步验证计划。'].entries()){
      const req={...request,question,requestId:'r'+i,autoTeam:i!==3};
      const answer=await researchChat(db,req,signal);
      assert.match(answer!,i===0?/没有时间戳/:/-1\.61 个百分点/);
      assert.match(answer!,/35\.80%/);
      const meta=JSON.parse(String(db.history().at(-1)!.meta));
      assert.equal(meta.units,0);
      assert.equal(meta.research.sources.length,4);
      assert.equal(Boolean(meta.team),i===2);
      if(i===2){
        assert.match(answer!,/1571\/3826/);
        assert.match(answer!,/1824\/3826/);
        assert.deepEqual(meta.team.trace.map((t:{role:string})=>t.role),['Supervisor','Planner','Planner','Reviewer']);
        assert.equal(await researchChat(db,req,signal),answer);
        await assert.rejects(researchChat(db,{...req,question:'比较两次实验'},signal),/请求编号/);
      }
    }
    assert.equal(db.history().length,4);
    assert.deepEqual(db.context('test'),[]);
  });

  test('Synthetic incompatible protocol, registry, samples, dataset and split prevent a delta',async()=>{
    const x=new Executor(['compare_runs'],signal,undefined,()=>fault('mismatch'));
    try{
      const r=await x.execute({key:'a',tool:'compare_runs',args:pair,requires:[]});
      assert.equal(r.comparable,false);
      assert.deepEqual(r.issues,['dataset_snapshot_id','eval_protocol_version','metric_registry_version','split_fingerprint','samples']);
      assert.ok(!('macro_delta' in r));
    }finally{await x.close();}
  });

  test('Protocol alone blocks both comparison and review',async()=>{
    const x=new Executor(['compare_runs','get_review'],signal,undefined,()=>fault('protocol'));
    try{
      for(const tool of ['compare_runs','get_review'] as const){
        const r=await x.execute({key:tool,tool,args:pair,requires:[]});
        assert.deepEqual(r,{comparable:false,issues:['eval_protocol_version']});
      }
    }finally{await x.close();}
  });

  test('A single disconnect recovers with fresh discovery and verified data',async()=>{
    let tries=0;
    const x=new Executor(['list_runs'],signal,undefined,()=>tries++===0?fault('disconnect'):localTransport());
    try{
      const r=await x.execute({...list,requires:[]});
      assert.equal(r.runs.length,2);
      assert.deepEqual(x.events.map(e=>e.state),['执行中','重连','已验证']);
    }finally{await x.close();}
  });

  for(const mode of ['disconnect','timeout']){
    test('Real child '+mode+' retries once and releases both processes',async()=>{
      const children:StdioClientTransport[]=[];
      const x=new Executor(['list_runs'],signal,undefined,()=>{
        const child=fault(mode);
        children.push(child);return child;
      },mode==='timeout'?120:8000);
      try{
        await assert.rejects(x.execute({...list,requires:[]}),new RegExp(mode));
        assert.deepEqual(x.events.map(e=>e.state),['执行中','重连','失败']);
      }finally{await x.close();}
      assert.equal(children.length,2);
      assert.ok(children.every(c=>c.pid===null));
    });
  }
}
