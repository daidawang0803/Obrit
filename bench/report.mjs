import {db,counts,all,read,get,hash} from './io.mjs'
import {seed,data} from './dataset.mjs'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
const out=(name,s)=>writeFileSync((archive?'docs/':'.runtime/bench-v3/')+name,s+'\n')
const json=(name,v)=>out(name,JSON.stringify(v,null,2))
const archive=process.argv.includes('--archive')
const file='benchmark-rows.json'
const bundle=archive?JSON.parse(read('docs/'+file)):{
 hash:hash(read('docs/benchmark-data.json')),
 plans:all('v2:T'),pilot1:all('plan:P'),pilot2:all('v2:P'),answers:all('answer:'),faults:all('fault:'),
 memory:all('rec:').map(({facts,...r})=>r),opt:get('optimization'),
 ledger:['plan:P%','diagnose:%','v2:P%','v2:T%','answer:%','vec:%','%'].map(k=>({k,...counts(k)})),
 statuses:db.prepare('select role,status,count(*) n,sum(sent) sent,sum(received) received,sum(units) units from calls group by role,status').all()
}
assert.equal(bundle.hash,hash(read('docs/benchmark-data.json')))
const {plans,pilot1,pilot2,answers,faults,memory,opt}=bundle
const extra=archive?JSON.parse(read('docs/benchmark-extra-rows.json')):{
 control:all('control:'),ledger:[...bundle.ledger.slice(0,-1),{k:'control:%',...counts('control:%')},bundle.ledger.at(-1)],statuses:bundle.statuses}
const {ledger,statuses,control}=extra
assert.deepEqual([plans.length,pilot1.length,pilot2.length,answers.length,faults.length,memory.length],[500,25,25,180,100,10080])
assert.ok(opt&&ledger.at(-1).reserved===0)
assert.equal(control.length,100)
const groups=[...'ABCDES'],retrieval=[...'ABCDEFG']
if(!archive){
 out(file,JSON.stringify(bundle))
 json('benchmark-extra-rows.json',extra)
}else assert.equal(hash(read('docs/'+file)),JSON.parse(read('docs/benchmark-extra-lock.json')).original)
plans.push(...control)
const sub=(rows,g)=>rows.filter(x=>x.g===g)
for(const g of groups)assert.deepEqual(sub(plans,g).map(x=>x.id).sort(),data.tasks.map(x=>x.id).sort())
for(const g of ['C','D'])assert.ok(sub(plans,g).every(t=>t.requests===3))
const sum=(a,k)=>a.reduce((s,x)=>s+(+x[k]||0),0)
const div=(a,b)=>b?a/b:null
const mean=(a,k)=>div(sum(a,k),a.length)
const perc=(a,q)=>a.length?[...a].sort((u,v)=>u-v)[Math.ceil(a.length*q)-1]:null
const time=a=>({mean:mean(a,'ms'),p50:perc(a.map(x=>x.ms),.5),p95:perc(a.map(x=>x.ms),.95)})
function cost(a){
 const units=sum(a,'units'),tokens=sum(a,'sent')+sum(a,'received')
 return {requests:sum(a,'requests'),failures:sum(a,'failed'),tokens,avgTokens:tokens/a.length,cny:units/1e7,avgCny:units/1e7/a.length,perSuccess:div(units/1e7,sum(a,'success'))}
}
function recall(a){
 const tp=sum(a,'tp'),got=sum(a,'got'),want=sum(a,'want'),pos=a.filter(x=>x.want),neg=a.filter(x=>!x.want)
 return {n:a.length,tp,got,want,precision:div(tp,got),recall:div(tp,want),f1:div(2*tp,got+want),exact:sum(a,'exact'),em:mean(a,'exact'),value:mean(a,'value'),
   pos:pos.length,posExact:sum(pos,'exact'),neg:neg.length,falseAlarms:neg.filter(x=>x.got).length,falseRate:div(neg.filter(x=>x.got).length,neg.length),omission:div(want-tp,want),mrr:mean(pos,'rr'),ndcg5:mean(pos,'ndcg'),...time(a)}
}
function plan(a){
 const withTool=a.filter(x=>x.args!==null),retried=a.filter(x=>x.repairs)
 return {n:a.length,success:sum(a,'success'),rate:mean(a,'success'),constraints:mean(a,'constraints'),dag:mean(a,'dag'),selection:mean(a,'selection'),parameters:mean(withTool,'args'),citation:mean(withTool,'citation'),toolN:withTool.length,
  reviews:sum(a,'review'),rejects:sum(a,'rejected'),returnRate:div(sum(a,'rejected'),sum(a,'review')),replans:retried.length,replanOK:sum(retried,'success'),repairRate:mean(retried,'success'),overlap:mean(a,'overlap'),first:sum(a,'first'),...cost(a),...time(a)}
}
const memories=['old','new10','new50'].flatMap(dataset=>retrieval.map(g=>({dataset,g,...recall(sub(memory,g).filter(x=>x.dataset===dataset))})))
const qa=['none','F','G'].map(g=>{
 const a=sub(answers,g),p=a.filter(x=>x.positive),n=a.filter(x=>!x.positive)
 return {g,n:a.length,correct:sum(a,'success'),rate:mean(a,'success'),positive:p.length,posOK:sum(p,'success'),negative:n.length,negOK:sum(n,'success'),...time(a),...cost(a)}
})
const planning=groups.map(g=>({g,...plan(sub(plans,g))}))
const domains=[...new Set(plans.map(x=>x.domain))]
const byDomain=domains.map(domain=>({domain,...Object.fromEntries(groups.map(g=>[g,sum(sub(plans,g).filter(x=>x.domain===domain),'success')]))}))
const byType=[...new Set(data.memory.map(x=>x.type))].map(type=>({type,...Object.fromEntries(retrieval.map(g=>[g,sum(sub(memory,g).filter(x=>x.dataset==='new10'&&x.type===type),'exact')]))}))
const fault=(a)=>({n:a.length,ok:sum(a,'ok'),rate:mean(a,'ok'),duplicates:sum(a,'duplicate'),...time(a)})
const reliability=['recovered','blocked','dedup'].map(type=>({type,...fault(faults.filter(t=>t.type===type))}))
const faultsByKind=[...new Set(faults.map(t=>t.kind))].map(kind=>({kind,...fault(faults.filter(t=>t.kind===kind))}))
function paired(a,g1,g2,k='success'){
 const b=new Map(sub(a,g2).map(x=>[x.id,x[k]]))
 const d=sub(a,g1).map(x=>x[k]-b.get(x.id))
 assert.ok(d.every(Number.isFinite))
 const avg=v=>v.reduce((s,x)=>s+x,0)/v.length
 let s=seed
 const samples=Array.from({length:2000},()=>avg(d.map(()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return d[Math.floor(s/4294967296*d.length)]})))
 return {pair:g1+'−'+g2,metric:k,n:d.length,diff:avg(d),low:perc(samples,.025),high:perc(samples,.975),wins:d.filter(x=>x>0).length,losses:d.filter(x=>x<0).length}
}
const self=plans.filter(t=>!['求职','开发','科研','工具'].includes(t.domain))
const ci=[...['BA','CA','DA','DC','ED','EA','SA','ES'].map(x=>paired(plans,...x)),paired(plans,'D','C','ms'),
 {...paired(self,'E','D'),subset:'self'},...['F','G'].map(g=>paired(answers,g,'none')),paired(answers,'G','F'),...['BA','DB','FE','GF'].map(x=>paired(memory.filter(r=>r.dataset==='new10'),...x,'exact'))]
const dev=[pilot1,pilot2].map((a,i)=>({version:i+1,...plan(a)}))
const summary={memories,qa,planning,byDomain,byType,reliability,faultsByKind,ci,dev,ledger,statuses,opt}
json('benchmark-summary.json',summary)
const csv=(name,rows)=>{
 const keys=[...new Set(rows.flatMap(r=>Object.keys(r)))]
 const cell=x=>'"'+String(x??'').replaceAll('"','""')+'"'
 out(name,'\ufeff'+[keys,...rows.map(x=>keys.map(k=>x[k]))].map(row=>row.map(cell).join(',')).join('\n'))
}
csv('benchmark-summary.csv',Object.entries(summary).filter(([k])=>k!=='opt').flatMap(([section,rows])=>rows.map(x=>({section,...x}))))
csv('benchmark-plans.csv',plans)
const f=(x,d=1)=>x===null?'—':x.toFixed(d)
const pct=x=>x===null?'—':f(100*x)+'%'
const tab=(head,a)=>[head,head.map(()=> '---'),...a].map(row=>'| '+row.join(' | ')+' |').join('\n')
const parts=['# 冻结评测结果表','逐行数据见 [脱敏记录](benchmark-rows.json)。百分数按行内标注分母计算，空项表示无适用分母。计时单位为毫秒。']
for(const name of ['old','new10','new50']){
 parts.push('## 检索 '+name,tab(['组','场景','P','R','F1','字段 EM','值 EM','误触发','漏字段','MRR','nDCG@5','P50','P95'],memories.filter(r=>r.dataset===name).map(r=>[r.g,r.n,pct(r.precision),pct(r.recall),pct(r.f1),r.exact,pct(r.value),r.falseAlarms+'/'+r.neg,pct(r.omission),f(r.mrr,3),f(r.ndcg5,3),f(r.p50,3),f(r.p95,3)])))
}
parts.push('## 新题小库各类精确匹配数（每类 5 题）',tab(['类别',...retrieval],byType.map(Object.values)),
'## 千问结构化回答',tab(['组','正确','有值正确','空集正确','无效响应','均 Token','均元','P50','P95'],qa.map(r=>[r.g,r.correct+'/'+r.n,r.posOK+'/'+r.positive,r.negOK+'/'+r.negative,r.failures,f(r.avgTokens),f(r.avgCny,7),f(r.p50),f(r.p95)])),
'## 规划交付和资源',tab(['组','成功率','约束','合法交付','请求','均 Token','均元','成功均摊元','平均 ms','P50','P95'],planning.map(r=>[r.g,pct(r.rate),pct(r.constraints),pct(r.dag),r.requests,f(r.avgTokens),f(r.avgCny,7),f(r.perSuccess,7),f(r.mean),f(r.p50),f(r.p95)])),
tab(['组','模式命中','参数','核验引用','退回 / 审核','退回率','重拟成功 / 重拟','重拟成功率'],planning.map(r=>[r.g,pct(r.selection),pct(r.parameters),pct(r.citation),r.rejects+'/'+r.reviews,pct(r.returnRate),r.replanOK+'/'+r.replans,pct(r.repairRate)])),
'## 每类成功数（每类 10 题）',tab(['类别',...groups],byDomain.map(Object.values)),
'## 按任务配对重采样 95% 区间',tab(['组差','指标','n','差','下界','上界','正差','负差'],ci.map(r=>[r.pair,r.metric,r.n,...[r.diff,r.low,r.high].map(v=>r.metric==='ms'?f(v):f(v*100)+' pp'),r.wins,r.losses])),
'## 故障注入',tab(['类型','符合预期','平均 ms','P50','P95'],[...reliability,...faultsByKind].map(r=>[r.type??r.kind,r.ok+'/'+r.n,f(r.mean,2),f(r.p50,2),f(r.p95,2)])),
'## 总账',tab(['范围','请求','失败','输入','输出','估算元','未结算元'],ledger.map(r=>[r.k,r.requests,r.failed,r.sent,r.received,f(r.units/1e7,7),f(r.reserved/1e7,7)])))
out('benchmark-tables.md',parts.join('\n\n'))
console.log('Exported',plans.length,answers.length,memory.length,faults.length,ledger.at(-1))
