import {Journal} from '../dist/store.js'
import {rank} from '../dist/memory.js'
import {hybrid} from '../dist/retrieval.js'
import {data,shuffle} from './dataset.mjs'
import {read,hash,save,get,all,api,chat,counts,pool,authorize,live,checkStop} from './io.mjs'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
const vectors=new Map()
const histories=[]
const activeText=p=>Object.entries(p).filter(([n])=>n!=='性别').map(([n,v])=>n+' · '+v)
const extras=Object.fromEntries(Array.from({length:40},(_,i)=>['经历 · '+['开发语言','研究课题','实习地点','饮品测评'][i%4]+i,'课程练习'+i+'记录']))
const eq=(a,b)=>Array.isArray(a)&&JSON.stringify([...a].sort())===JSON.stringify([...b].sort())
const date='2026-12-27'
async function load(){
 const wanted=new Set(),questions=new Set(),dialogs=new Set()
 let diff=0
 for(const size of ['240','100','final']){
  const raw=read('docs/recall-'+size+'.json'),id=hash(raw).slice(0,10)
  const {profiles,cases}=JSON.parse(raw)
  assert.equal(cases.length,Number(size)||100);assert.equal(profiles.length,3)
  const texts=[...new Set([...cases.map(x=>x.q),...profiles.flatMap(activeText)])]
  for(let i=0;i<texts.length;i+=10){
   const batch=texts.slice(i,i+10),file='.runtime/recall-'+id+'/'+hash(JSON.stringify(['text-embedding-v4',512,batch]))+'.json'
   if(existsSync(file)){
    const v=JSON.parse(read(file)).vectors
    batch.forEach((x,j)=>{assert.equal(v[j].length,512);vectors.set(x,v[j])})
   }
   batch.forEach(x=>wanted.add(x))
  }
  for(const c of cases){questions.add(c.q);dialogs.add([c.prev,c.q].join('|'));assert.ok(profiles.every(p=>c.expected.every(n=>n in p)))}
  histories.push({size,profiles,cases,id})
 }
 for(const t of data.memory){
  if(questions.has(t.q))diff++
  for(const x of [t.q,...activeText(t.values),...activeText(extras)])wanted.add(x)
 }
 const missing=[...wanted].filter(x=>!vectors.has(x))
 console.log({entries:440,distinct:questions.size,contexts:dialogs.size,reused:diff,oldCache:vectors.size,additional:missing.length})
 const batches=[]
 for(let i=0;i<missing.length;i+=10)batches.push(missing.slice(i,i+10))
 await pool(batches,3,async input=>{
  const k='vec:'+hash(JSON.stringify(input))
  let result=get(k)
  if(!result&&live){result=await api(k,'vector',{input,dimensions:512,encoding_format:'float'},0);save(k,result)}
  if(result)input.forEach((x,i)=>vectors.set(x,result[i]))
 })
}
function dense(q,rows){
 const a=vectors.get(q),an=Math.hypot(...a)
 return rows.filter(x=>x.name!=='性别').map(x=>{
  const v=vectors.get(x.name+' · '+x.value)
  return [x.name,a.reduce((s,val,i)=>s+val*v[i],0)/(an*Math.hypot(...v))]
 }).filter(x=>x[1]>=.50).sort((a,b)=>b[1]-a[1]).slice(0,5).map(x=>x[0])
}
function metric(list,t){
 const names=list.map(x=>x.name),hits=names.map(k=>+t.expected.includes(k)),tp=hits.reduce((a,b)=>a+b,0),want=t.expected.length
 const dcg=arr=>arr.slice(0,5).reduce((s,x,i)=>s+x/Math.log2(2+i),0)
 return {tp,got:list.length,want,exact:+eq(names,t.expected),value:+(eq(names,t.expected)&&list.every(x=>t.values[x.name]===x.value)),
  rr:tp?1/(1+hits.indexOf(1)):0,ndcg:want?dcg(hits)/dcg(Array(want).fill(1)):0,names}
}
async function run(j,t,dataset,thread,canDense){
 const {q,prev}=t
 if(prev)j.recordTeam(thread,prev,'已查询','{}')
 const active=j.memories.active(date)
 const candidates=active.map(f=>({id:f.name,field:f.name,text:f.name+' '+f.value}))
 const lookup=names=>names.map(n=>active.find(f=>f.name===n))
 const groups={
  A:()=>rank(q,active),B:()=>lookup(hybrid(q,candidates).slice(0,5).map(x=>x.id)),
  C:()=>lookup(dense(q,active)),D:()=>lookup(hybrid(q,candidates,undefined,dense(q,active)).slice(0,5).map(x=>x.id)),
  E:()=>j.builder.build('',q,date,true).facts,F:()=>j.builder.build(thread,q,date,true).facts,
  G:async()=>{
   const r=await j.manager.semantic(thread,q,date,async input=>({vectors:input.map(s=>vectors.get(s)),tokens:0,units:0}))
   return j.builder.build(thread,q,date,true,r.dense).facts
  }}
 for(const g of shuffle(Object.keys(groups),t.id.length+q.length)){
  const k=['rec',dataset,t.id,g].join(':')
  if(get(k)||(!canDense&&'CDG'.includes(g)))continue
  const start=performance.now()
  const result=await groups[g]()
  save(k,{dataset,id:t.id,type:t.type,g,ms:performance.now()-start,...metric(result,t),facts:dataset==='new10'?result.map(x=>[x.name,x.value]):[]})
 }
}
export async function memory(){
 if(live)await authorize()
 await load()
 for(const {size,profiles,cases,id} of histories){
  for(const [pi,values] of profiles.entries()){
   const j=new Journal()
   for(const [key,value] of Object.entries(values))j.remember(key,value)
   for(const [i,t] of cases.entries())await run(j,{...t,type:t.label,id:size+'-'+(i+1)+'-'+(pi+1),values},'old','q'+i,vectors.has(t.q)&&activeText(values).every(x=>vectors.has(x)))
   j.close()
  }
  const path='.runtime/recall-'+id+'-v2-live.json'
  if(existsSync(path)){
   const saved=JSON.parse(read(path))
   for(const method of ['keyword','local','qwen']){
    let different=0,n=0
    for(const r of saved.results){
     const now=get('rec:old:'+size+'-'+r.id+'-'+r.profile+':'+({keyword:'A',local:'F',qwen:'G'})[method])
     if(now){n++;if(!eq(now.names,r[method]))different++}
    }
    console.log({size,method,n,different})
   }
  }
 }
 for(const t of data.memory)for(const scale of [10,50]){
  const j=new Journal()
  for(const [key,value] of Object.entries({...data.profile,...(scale===50?extras:{})}))if(key!==t.missing)j.remember(key,value)
  if(t.change)j.memories.save({...t.change,kind:'偏好'},t.change.expired?'2026-12-26':null)
  await run(j,t,'new'+scale,'thread',vectors.has(t.q)&&activeText({...t.values,...(scale===50?extras:{})}).every(x=>vectors.has(x)))
  j.close()
 }
 console.log('retrieval',all('rec:').length,counts('vec:%'))
 if(!live)return
 await pool(shuffle(data.memory),8,async(t,i)=>{
  for(const g of shuffle(['none','F','G'],i+98)){
   const k='answer:'+t.id+':'+g
   if(get(k))continue
   const facts=g==='none'||['隐私拒绝','第三方'].includes(t.type)?[]:get('rec:new10:'+t.id+':'+g).facts
   const start=performance.now()
   let success=0,error=false
   try{
    const r=await chat(k,'answer','你是档案查询器。仅根据本轮资料回答关于用户个人的信息，上一问只用来理解指代。返回 {"values":["原样的字段值"]}，问年份推算时只填四位数字年份。拒绝共享、问第三方、无关或没有依据都返回空数组，不猜测。',{上问:t.prev,问题:t.q,资料:facts},100)
    success=+eq(r.values,t.answer)
   }catch(e){checkStop(e);error=true}
   save(k,{id:t.id,g,success,type:t.type,positive:t.answer.length>0,error,ms:performance.now()-start,...counts(k)})
  }
 })
 console.log('answers',all('answer:').length,counts('answer:%'))
}
