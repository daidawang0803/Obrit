import {counts,live,all,db} from './io.mjs'
import {plans} from './plan.mjs'
import {memory} from './memory.mjs'
import {faults} from './faults.mjs'
const cmd=process.argv[2]
if(cmd==='pilot'||cmd==='plans')await plans(cmd==='pilot')
else if(cmd==='memory')await memory()
else if(cmd==='faults')await faults()
else if(cmd==='status'){
 console.log('saved rows',all('v2:T').length,all('v2:P').length,all('answer:').length,all('rec:').length,all('fault:').length)
 console.table(db.prepare('select status,count(*) n from calls group by status').all())
}else console.log('Offline. Choose pilot, plans, memory, faults or status. Paid requests require --live-synthetic.')
console.log('phase 3',counts())
db.close()
