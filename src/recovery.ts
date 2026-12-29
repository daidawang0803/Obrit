import {Journal} from './store.js';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const date='2030-01-01';
const submit={action:'submit',index:0,revision:3,file:'proof.txt',content:Buffer.from('synthetic test result').toString('base64')};
function prepare(db:Journal){
  const id=db.add('测试恢复','2030-01-20');
  db.plans.apply(id,{action:'draft',revision:0},date);
  db.plans.apply(id,{action:'approve',revision:1},date);
  db.plans.apply(id,{action:'start',index:0,revision:2},date);
  db.plans.apply(id,submit,date);
}
if(process.argv[2]==='--child'&&process.send){
  const childDb=new Journal(process.argv[3]);
  await childDb.traces.run('plan',async()=>{
    prepare(childDb);
    process.send!('committed');
    await new Promise(()=>setInterval(()=>{},1000));
  });
}else{
  const dir=mkdtempSync(join(tmpdir(),'obrit-checkpoint-'));
  const path=join(dir,'crash.db');
  try{
    const baseline=new Journal();
    prepare(baseline);
    const child=spawn(process.execPath,[fileURLToPath(import.meta.url),'--child',path],{stdio:['ignore','ignore','inherit','ipc']});
    await new Promise<void>((resolve,reject)=>{
      let notified=false;
      const timer=setTimeout(()=>{child.kill('SIGKILL');reject(Error('timeout'));},15000);
      child.on('message',m=>{if(m==='committed'){notified=true;child.kill('SIGKILL');}});
      child.on('error',reject);
      child.on('exit',()=>{clearTimeout(timer);if(notified)resolve();else reject(Error('child failed'));});
    });
    const restored=new Journal(path);
    try{
      restored.traces.recover();
      assert.equal(restored.traces.recent()[0].nodes[0].state,'interrupted');
      restored.traces.recover();
      assert.equal(restored.traces.recent().length,1);
      console.log('PASS · 进程中断轨迹已标记，二次恢复没有重复记录。');
      assert.deepEqual(restored.plans.read(1),baseline.plans.read(1));
      assert.throws(()=>restored.plans.apply(1,submit,date),/重复/);
      assert.equal(restored.plans.view().files.length,1);
      assert.throws(()=>restored.update(1));
      restored.plans.apply(1,{action:'accept',revision:4,index:0},date);
      assert.equal(restored.plans.read(1)?.tasks[0].stage,'done');
      console.log('PASS · 强制结束后恢复到待验收，重放被拒绝，证据仅一份，人工审核可继续。');
    }finally{restored.close();baseline.close();}
  }finally{rmSync(dir,{recursive:true,force:true});}
}
