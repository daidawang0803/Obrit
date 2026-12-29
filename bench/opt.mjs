// Development-only ablation. Do not deploy this skip rule into the frozen application.
import {Journal} from '../dist/store.js'
import {read,hash,save,get} from './io.mjs'
import {data,shuffle} from './dataset.mjs'
import {existsSync} from 'node:fs'
import assert from 'node:assert/strict'
const raw=read('docs/recall-240.json'),{cases,profiles}=JSON.parse(raw)
const words=[...new Set([...cases.map(x=>x.q),...profiles.flatMap(p=>Object.entries(p).filter(([n])=>n!=='性别').map(([n,v])=>n+' · '+v))])]
const v=new Map()
for(let i=0;i<words.length;i+=10){
 const batch=words.slice(i,i+10),file='.runtime/recall-'+hash(raw).slice(0,10)+'/'+hash(JSON.stringify(['text-embedding-v4',512,batch]))+'.json'
 const vec=existsSync(file)?JSON.parse(read(file)).vectors:null
 if(vec)batch.forEach((x,j)=>v.set(x,vec[j]))
}
if(v.size<words.length){
 const wanted=[...new Set([...words,...['100','final'].flatMap(size=>{
  const {cases,profiles}=JSON.parse(read('docs/recall-'+size+'.json'))
  return [...cases.map(x=>x.q),...profiles.flatMap(p=>Object.entries(p).filter(([n])=>n!=='性别').map(([n,w])=>n+' · '+w))]
 })])]
 const extra=Object.fromEntries(Array.from({length:40},(_,i)=>['经历 · '+['开发语言','研究课题','实习地点','饮品测评'][i%4]+i,'课程练习'+i+'记录']))
 const texts=[...new Set([...wanted,...data.memory.flatMap(t=>[t.q,...Object.entries({...t.values,...extra}).filter(([n])=>n!=='性别').map(([n,w])=>n+' · '+w)])])]
 for(let i=0;i<texts.length;i+=10){
  const batch=texts.slice(i,i+10),r=get('vec:'+hash(JSON.stringify(batch)))
  if(r)batch.forEach((x,j)=>v.set(x,r[j]))
 }
}
assert.ok(words.every(x=>v.has(x)),'development vectors required')
const result=[]
for(const [pi,p] of profiles.entries()){
 const pair=[new Journal(),new Journal()]
 for(const db of pair)for(const [k,x] of Object.entries(p))db.remember(k,x)
 try{
  for(const [i,t] of cases.entries()){
   const row={id:i+1,profile:pi+1}
   for(const mode of shuffle([0,1],2026+i)){
    const db=pair[mode],thread='r'+i
    if(t.prev)db.recordTeam(thread,t.prev,'已查','{}')
    const start=performance.now()
    let calls=0,items=0
    const embedding=async input=>{calls++;items+=input.length;return {vectors:input.map(x=>v.get(x)),units:0,tokens:0}}
    const dense=mode&&db.manager.route(thread,t.q).fields.length?[]:(await db.manager.semantic(thread,t.q,'2026-12-27',embedding)).dense
    const names=db.builder.build(thread,t.q,'2026-12-27',true,dense).facts.map(x=>x.name)
    row[mode]={ms:performance.now()-start,calls,items,exact:+(names.length===t.expected.length&&names.every(x=>t.expected.includes(x))),names}
   }
   result.push(row)
  }
 }finally{pair.forEach(db=>db.close())}
}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const out={n:result.length,orderDiff:result.filter(r=>!same(r[0].names,r[1].names)).length,setDiff:result.filter(r=>!same([...r[0].names].sort(),[...r[1].names].sort())).length,strategies:[0,1].map(i=>{
 const a=result.map(r=>r[i]),sum=k=>a.reduce((n,x)=>n+x[k],0),ms=a.map(x=>x.ms).sort((a,b)=>a-b)
 return {mode:i?'explicit-skip':'original',calls:sum('calls'),items:sum('items'),exact:sum('exact'),mean:sum('ms')/a.length,p50:ms[359],p95:ms[683]}
})}
console.log(out)
if(!get('optimization'))save('optimization',out)
