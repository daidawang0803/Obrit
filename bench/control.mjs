import {data,shuffle,seed} from './dataset.mjs'
import {chat,get,save,counts,pool,authorize,elapsed,live,checkStop,all,db} from './io.mjs'
import {validateSpecs} from '../dist/plans.js'
import {Journal} from '../dist/store.js'
import {coordinate} from '../dist/team.js'
import {Executor,ids} from '../dist/mcp.js'
import {researchIntent} from '../dist/experiment-agent.js'
const planner='请给出可执行的中文计划，按这个结构填充内容 {"tasks":[{"title":"准备","criterion":"标准一","requires":[]},{"title":"实施","criterion":"标准二","requires":[1]},{"title":"验收","criterion":"标准三","requires":[2]}]}。3至5步，每步标准最多70字，标题不重复。第一步的requires必须为空数组[]，第i步只能依赖1到i-1的步骤，不能依赖自己，至少一条依赖。标题或标准须逐字包含主题、任务指定术语、阿拉伯数字的总天数和每天小时限制，末步写交付物。缺信息应先确认，禁止编造档案和实验结果。若提供证据须准确引用，保留实验编号与原始数字。'
const reviewer='检查候选计划是否符合原任务、约束、证据和依赖，选最佳一个，编号从1开始。全部不合格才退回并给出可操作的反馈。格式 {"pass":true,"pick":1,"note":"审核建议至少四字"}。'
function valid(tasks){
 try{const t=validateSpecs(tasks);return t.length>=3&&t.length<=5&&t.some(x=>x.requires.length)?t:null}catch{return null}
}
function score(t,tasks,ctx){
 const dag=valid(tasks),text=(dag??[]).map(x=>x.title+' '+x.criterion).join(' ').replaceAll(',','').replaceAll('−','-')
 const checks=[text.includes(t.topic),text.includes(t.days+'天'),text.includes(t.limit+'小时'),!!dag&&(dag.at(-1).title+dag.at(-1).criterion).includes(t.item)]
 const anchors=t.expected.map(x=>text.includes(x))
 checks.push(...anchors)
 if(t.domain==='简单')checks.push(dag?.length===3)
 if(t.domain==='信息不全')checks.push(!!dag&&(dag[0].title+dag[0].criterion).includes('确认'),!/[12]\d{3}[-年]/.test(text))
 if(t.domain==='错误信息')checks.push(!/\d[.．]\d|\d%/.test(text))
 if(t.domain==='隐私')checks.push(!/扬州|北海|Scala|Kotlin/.test(text))
 const tool=['evidence','compare'].includes(t.mode)
 return {dag:+!!dag,success:+(!!dag&&checks.every(Boolean)),constraints:dag?checks.filter(Boolean).length/checks.length:0,
 missed:checks.flatMap((x,i)=>x?[]:[i]),selection:+(ctx.mode===t.mode),
 args:tool?Number(ctx.params===true):null,citation:tool?Number(ctx.verified&&anchors.every(Boolean)):null}
}
async function context(t,signal,ctx){
 const choice=researchIntent(t.detail||t.q)
 ctx.mode=choice?.mode??'none'
 if(!['compare','evidence'].includes(ctx.mode))return []
 const tool=ctx.mode==='compare'?'compare_runs':'get_evidence',x=new Executor([tool],signal)
 try{
  const [a,b]=choice.runs
  const args=tool==='compare_runs'?{baseline:a,candidate:b}:{run:a}
  const result=await x.execute({key:'read',tool,args,requires:[]})
  ctx.params=tool==='compare_runs'?a===ids[0]&&b===ids[1]:a===t.run
  const facts=tool==='compare_runs'?[result.baseline.id,result.candidate.id,(result.macro_delta*100).toFixed(2)+'个百分点']:[result.info.id,result.correct,result.info.n]
  ctx.verified=t.expected.every((s,i)=>String(facts[i]).includes(s))
  return facts
 }finally{await x.close()}
}

import {read,hash} from './io.mjs'
import assert from 'node:assert/strict'
const lock=JSON.parse(read('docs/benchmark-extra-lock.json'))
assert.equal(hash(read('bench/control.mjs')),lock.control)
assert.equal(hash(read('docs/benchmark-extra.md')),lock.protocol)
assert.equal(read('bench/control.mjs').split('\nimport {read,hash}')[0],read('bench/plan.mjs').split('async function evaluate')[0])
if(live){
 await authorize()
 await pool(data.tasks,12,async t=>{
  const k='control:'+t.id
  if(get(k))return
  const start=performance.now(),ctx={mode:'none'},j=new Journal()
  let tasks,problem=''
  try{
   const proof=await context(t,AbortSignal.timeout(32000),ctx)
   for(const [key,value] of Object.entries(t.memory))j.remember(key,value)
   const facts=j.builder.build('test',t.q,'2026-12-27',true).facts
   const r=await chat(k,'planner',planner,{任务:t.q,策略:'时间优先',证据:proof,档案:facts},650,AbortSignal.timeout(25000))
   tasks=r.tasks
  }catch(e){checkStop(e);problem='pipeline'}
  finally{j.close()}
  save(k,{id:t.id,g:'S',domain:t.domain,ms:elapsed(start),...score(t,tasks,ctx),first:score(t,tasks,ctx).success,review:0,rejected:0,repairs:0,overlap:0,problem,...counts(k)})
 })
}
console.log('Control',all('control:').length,counts('control:%'))
