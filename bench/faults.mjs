import {Journal} from '../dist/store.js'
import {Executor,localTransport} from '../dist/mcp.js'
import {EmbeddingGuard,httpStatus,bounded,parseObject,permittedTool} from '../dist/resilience.js'
import {coordinate} from '../dist/team.js'
import {chatTeam} from '../dist/chat-team.js'
import {template} from '../dist/plans.js'
import {resolve} from 'node:path'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {setTimeout as sleep} from 'node:timers/promises'
import {data,shuffle} from './dataset.mjs'
import {save,get,elapsed,all} from './io.mjs'
const expected={network:'network',timeout:'TimeoutError',json:'invalid_json',tool:'invalid_tool',plannerBoth:'branch',cancel:'AbortError',budget:'budget',permission:'denied',memory:'请重新提问，相关记忆已变化',review:'rejected',argument:'invalid_args'}
async function test({kind,j}){
 const key='fault:'+kind+':'+j
 if(get(key))return
 const db=new Journal(),ac=new AbortController(),s=ac.signal
 let attempts=0,observed='',duplicate=0
 const start=performance.now()
 try{
  const role=async(name,input)=>{
   if(name==='Planner'){
    attempts++
    if(kind==='plannerBoth'||(kind==='plannerA'&&JSON.parse(input).strategy==='时间优先')){await sleep(j+1);throw Error('branch')}
   }
   if(kind==='memory')db.remember('求职城市','候选城市'+j)
   return {object:name==='Supervisor'?{focus:'测试'+j,memory:false}:name==='Planner'?{tasks:template('测试计划')}:{pass:kind!=='review',pick:1,note:'合成审核'+j},units:0}
  }
  if(['429','503','network'].includes(kind)){
   const guard=new EmbeddingGuard()
   await guard.request(s,async()=>{attempts++;await sleep(j*2)
    if(kind==='network')throw Error('network')
    if(attempts<2+j%2)httpStatus(+kind)
   })
   if(attempts===2+j%2)observed='recovered'
  }else if(kind==='timeout'||kind==='cancel'){
   if(kind==='cancel')setTimeout(()=>ac.abort(),5+j*3)
   await bounded(s,kind==='cancel'?300:5+j*3,async signal=>sleep(500,undefined,{signal}))
  }else if(kind==='json')parseObject(['{','[]','null','[1]','{"incomplete":','not-json'][j])
  else if(kind==='tool')permittedTool('no_such_tool_'+j,true)
  else if(kind==='budget')db.reserve('test',101+j,100)
  else if(kind==='memory'){
   db.remember('求职城市','甲城')
   await chatTeam(db,{question:'结合我的求职城市，制定两周实习投递计划',thread:'t',share:true,cloud:true},s,undefined,role)
  }else if(['plannerA','plannerBoth','review'].includes(kind)){
   const r=await coordinate(db,{title:'合成任务'+j,date:'2026-12-27',due:null},[],true,s,()=>{},role)
   if(kind==='plannerA'&&r.specs.length===3&&attempts===2)observed='recovered'
   if(kind==='review'&&!r.specs.length&&r.trace.filter(x=>x.role==='Reviewer').length===2)observed='rejected'
  }else{
   const x=new Executor(kind==='permission'?[]:['get_run','list_runs'],s,undefined,()=>{
    attempts++
    if(kind==='exit'&&attempts===1)return new StdioClientTransport({command:process.env.OBRIT_MCP_PYTHON||'python',args:['-I','-B',resolve('examples/mcp_fault.py'),'disconnect'],stderr:'ignore'})
    return localTransport()
   },8000+100*j)
   try{
    const step={key:'k'+j,tool:'list_runs',args:{},requires:[]}
    if(kind==='argument'||kind==='permission')await x.execute({...step,tool:'get_run',args:{run:'unknown'+j}})
    else if(kind==='duplicate'){
     const rows=await Promise.all(Array.from({length:2+j},()=>x.execute(step)))
     duplicate=x.events.filter(e=>e.state==='已验证').length-1
     if(!duplicate&&rows.every(r=>r.runs.length===2)&&attempts===1)observed='dedup'
    }else if(kind==='exit'&&(await x.execute(step)).runs.length===2&&attempts===2)observed='recovered'
   }finally{await x.close()}
  }
 }catch(e){observed=['TimeoutError','AbortError'].includes(e.name)?e.name:e.message}
 finally{db.close()}
 const type=kind==='duplicate'?'dedup':kind in expected?'blocked':'recovered'
 const ok=observed===(expected[kind]??type)
 save(key,{kind,j,type,ok,ms:elapsed(start),attempts,duplicate,observed:ok?observed:'unexpected'})
}
export async function faults(){
 for(const t of shuffle(data.faults))await test(t)
 const rows=all('fault:')
 console.log('faults',rows.length,'failures',rows.filter(x=>!x.ok))
}
