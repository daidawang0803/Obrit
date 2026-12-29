import {read,hash} from './io.mjs'
import {data} from './dataset.mjs'
import assert from 'node:assert/strict'
const readJSON=name=>JSON.parse(read('docs/'+name+'.json'))
const main=readJSON('benchmark-rows'),extra=readJSON('benchmark-extra-rows'),m=readJSON('benchmark-summary')
const old=new Map(main.memory.filter(x=>x.dataset==='old').map(x=>[x.id+x.g,x]))
assert.equal(hash(read('docs/benchmark-rows.json')),readJSON('benchmark-extra-lock').original)
const seen=new Set()
let matched=0
for(const n of ['240','100','final']){
 const source=readJSON('recall-'+n)
 source.cases.forEach(c=>seen.add(c.q))
 const csv=read('Obrit-recall-'+n+'-v2.csv').replace(/^\uFEFF/,'').trim().split('\n').slice(1)
 assert.equal(csv.length,source.cases.length*9)
 for(const row of csv){
  const fields=row.slice(1,-1).split('","').map(x=>x.replaceAll('""','"'))
  assert.equal(fields.length,11)
  const [i,j,,prior,q,,strategy,hits,,extras,ok]=fields
  assert.equal(q,source.cases[i-1].q);assert.equal(prior,source.cases[i-1].prev??'')
  const g={'旧关键词':'A','本地混合':'F','混合加千问':'G'}[strategy]
  const now=old.get([n,i,j].join('-')+g)
  assert.deepEqual([hits,extras].flatMap(x=>x.split('、')).filter(Boolean).sort(),[...now.names].sort())
  assert.equal(now.exact,+(ok==='是'));matched++
 }
}
assert.equal(seen.size,440);assert.equal(matched,3960)
assert.equal(new Set(data.memory.map(t=>t.q)).size,60)
assert.ok(data.memory.every(t=>!seen.has(t.q)))
assert.equal(new Set([...data.pilot,...data.tasks].map(t=>t.q)).size,105)
for(const [rows,width] of [[main.answers,180],[main.plans,500],[extra.control,100],[main.memory,10080]]){
 assert.equal(new Set(rows.map(x=>[x.dataset,x.g,x.id].join('/'))).size,width)
 assert.equal(rows.length,width)
}
assert.equal(main.faults.length,100)
assert.equal(new Set(main.faults.map(x=>x.kind+x.j)).size,100)
assert.deepEqual(m.ledger,extra.ledger)
const total=m.ledger.at(-1)
for(const field of ['requests','failed','units','received','sent','reserved'])
 assert.equal(m.ledger.slice(0,-1).reduce((s,r)=>s+r[field],0),total[field])
for(const field of ['units','sent','received'])
 assert.equal(m.statuses.reduce((s,r)=>s+r[field],0),total[field])
assert.equal(total.reserved,0)
assert.equal(m.statuses.reduce((s,r)=>s+r.n,0),total.requests)
assert.equal(m.statuses.filter(x=>x.status!=='ok').reduce((s,r)=>s+r.n,0),total.failed)
for(const [rows,k] of [[main.answers,'answer:%'],[main.plans,'v2:T%'],[extra.control,'control:%'],[main.pilot1,'plan:P%'],[main.pilot2,'v2:P%']]){
 const l=m.ledger.find(x=>x.k===k)
 for(const field of ['requests','failed','sent','received','units'])assert.equal(rows.reduce((s,x)=>s+x[field],0),l[field])
}
console.log('PASS · legacy rows',matched,'/ synthetic IDs, paired design and accounting verified',total)
