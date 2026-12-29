import {chat,authorize,read,save,get} from './io.mjs'
import {data} from './dataset.mjs'
import {validateSpecs} from '../dist/plans.js'
const k='diagnose:P0'
if(!get(k)){
 await authorize()
 const prompt=read('bench/plan-pilot-v1.mjs').split("const planner='")[1].split("'\n")[0]
 const r=await chat(k,'planner',prompt,{任务:data.pilot[0].q,策略:'时间优先',证据:[]},650)
 let error=''
 try{validateSpecs(r.tasks)}catch(e){error=e.message}
 save(k,{keys:Object.keys(r),deps:r.tasks?.map?.(x=>x.requires),error})
}
console.log(get(k))
