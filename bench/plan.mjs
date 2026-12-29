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
async function evaluate(t,g){
 const k='v2:'+t.id+':'+g
 if(get(k))return
 const start=performance.now(),ctx={mode:'none'},signal=AbortSignal.timeout(145000)
 const j=new Journal()
 let review=0,rejected=0,repairs=0,submitted,problem='',times=[],proof=[],first=null
 const candidate=async(strategy,extra,s)=>{
  const begin=performance.now()
  try{
   const value=await chat(k,'planner',planner,{任务:t.q,策略:strategy,证据:proof,...extra},650,s)
   if(!first)first=value.tasks
   return value
  }finally{times.push([begin,performance.now()])}
 }
 const judge=async(choices,extra,s)=>{
  review++
  const order=shuffle(choices.map((_,i)=>i),seed+Number(t.id.slice(1)))
  const r=await chat(k,'reviewer',reviewer,{任务:t.q,证据:proof,候选:order.map(i=>choices[i]),...extra},180,s)
  if(typeof r.pass!=='boolean'||!Number.isInteger(r.pick)||!order.includes(r.pick-1)||typeof r.note!=='string')throw Error('review-format')
  if(!r.pass)rejected++
  return {...r,pick:order[r.pick-1]+1}
 }
 try{
  if(g==='E'){
   proof=await context(t,signal,ctx)
   for(const [key,value] of Object.entries(t.memory))j.remember(key,value)
   const facts=j.builder.build('test',t.q,'2026-12-27',true).facts
   const result=await coordinate(j,{title:t.q,due:null,date:'2026-12-27'},facts,true,signal,()=>{},async(role,serialized,s)=>{
    const p=JSON.parse(serialized)
    let object
    if(role==='Supervisor')object=await chat(k,'supervisor','选择是否需要可用字段，输出 {"focus":"验收重点","memory":true}',{任务:t.q,可用:p.keys},180,s)
    if(role==='Memory')object=await chat(k,'memory','只返回直接相关字段名子集，格式 {"keys":[]}',{任务:t.q,可用:p.keys},180,s)
    if(role==='Planner'){
     if(p.feedback)repairs++
     object=await candidate(p.strategy,{档案:p.facts,重点:p.focus,反馈:p.feedback,上次:p.previous},s)
    }
    if(role==='Reviewer')object=await judge(p.choices?.map(x=>x.tasks)??[p.tasks],{档案:p.facts},s)
    return {object,units:0}
   })
   submitted=result.specs
  }else{
   const make=strategy=>candidate(strategy,{},AbortSignal.any([signal,AbortSignal.timeout(25000)]))
   const one=()=>make('时间优先'),two=()=>make('风险优先')
   const pair=g==='D'?await Promise.allSettled([one(),two()]):g==='C'?[...(await Promise.allSettled([one()])),...(await Promise.allSettled([two()]))]:await Promise.allSettled([one()])
   for(const r of pair)if(r.status==='rejected')checkStop(r.reason)
   const choices=pair.flatMap(r=>r.status==='fulfilled'?[valid(r.value.tasks)]:[]).filter(Boolean)
   if(g==='A')submitted=choices[0]
   else if(!choices.length&&['C','D'].includes(g)){
    await judge([[]],{说明:'无合法草案，请退回。'},signal)
   }else if(choices.length){
    const r=await judge(choices,{},AbortSignal.any([signal,AbortSignal.timeout(25000)]))
    if(r.pass)submitted=choices[r.pick-1]
    else if(g==='B'){
     repairs++
     const revised=await candidate('',{反馈:r.note,上次:choices[0]},AbortSignal.any([signal,AbortSignal.timeout(25000)]))
     const v=valid(revised.tasks)
     if(v&&(await judge([v],{},signal)).pass)submitted=v
    }
   }
  }
 }catch(e){checkStop(e);problem=['http429','invalid','timeout','network','truncated','review-format','task-limit'].includes(e.message)?e.message:'pipeline'}
 finally{j.close()}
 const ms=elapsed(start),overlap=times.length>1?Math.max(0,Math.min(times[0][1],times[1][1])-Math.max(times[0][0],times[1][0])):0
 const stats=counts(k)
 save(k,{id:t.id,g,domain:t.domain,...score(t,submitted,ctx),first:score(t,first,ctx).success,ms,overlap,review,rejected,repairs,problem,...stats})
}
export async function plans(pilot){
 const jobs=pilot?data.pilot:data.tasks
 if(!live){console.log('offline, cached plan rows',all('v2:').length);return}
 if(!pilot&&all('v2:P').length!==25)throw Error('pilot incomplete')
 await authorize()
 let n=0
 await pool(jobs,pilot?3:12,async(t,i)=>{
  for(const g of shuffle([...'ABCDE'],Math.imul(i+1,2654435761)>>>0))await evaluate(t,g)
  if(++n%5===0)console.log('completed',n,'/',jobs.length,counts('v2:%'))
 })
 const rows=all('v2:'+(pilot?'P':'T'))
 console.table([...'ABCDE'].map(g=>{const r=rows.filter(x=>x.g===g);return {g,n:r.length,ok:r.filter(x=>x.success).length,dag:r.filter(x=>x.dag).length,failed:r.reduce((a,x)=>a+x.failed,0),calls:r.reduce((a,x)=>a+x.requests,0)}}))
 console.table(db.prepare('select status,count(*) n from calls group by status').all())
}
