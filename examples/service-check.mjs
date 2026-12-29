// Local HTTP crash fixture. Suspend only the child after a chat commits, before it replies.
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'

if(process.send){
  if(process.argv.includes('--pause')){
    const {Journal}=await import('../dist/store.js')
    const record=Journal.prototype.recordTeam
    Journal.prototype.recordTeam=function(...args){
      record.apply(this,args)
      process.send('saved')
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25000)
    }
  }
  await import('../dist/server.js')
}else{
  const cwd=mkdtempSync(join(tmpdir(),'obrit-service-'))
  const origin='http://127.0.0.1:43825'
  const question={op:'ask',thread:'test',requestId:'request-test',value:'帮我查看最近两次实验的结果。'}
  const post=async body=>{
    const r=await fetch(origin+'/api',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
      signal:AbortSignal.timeout(30000),body:JSON.stringify(body)})
    assert.equal(r.status,200)
    return r.json()
  }
  let service
  const launch=async pause=>{
    service=fork(new URL(import.meta.url),['--demo','--recovery-test','--desktop',...(pause?['--pause']:[])],
      {cwd,stdio:['ignore','pipe','inherit','ipc']})
    const [data]=await once(service.stdout,'data',{signal:AbortSignal.timeout(12000)})
    assert.ok(String(data).includes(origin))
  }
  const stop=async()=>{
    if(!service||service.exitCode!==null||service.signalCode!==null)return
    const exit=once(service,'exit',{signal:AbortSignal.timeout(10000)})
    service.kill('SIGKILL')
    await exit
  }
  try{
    await launch(true)
    const committed=once(service,'message',{signal:AbortSignal.timeout(20000)})
    const lost=post(question).then(()=>false,()=>true)
    assert.equal((await committed)[0],'saved')
    await stop()
    assert.ok(await lost)
    await launch(false)
    const history=(await post(question)).history
    assert.equal(history.length,1)
    assert.match(history[0].answer,/35\.80%/)
    const {traces}=await post({op:'traces'})
    assert.equal(traces.length,2)
    assert.equal(traces[1].nodes[0].state,'interrupted')
    assert.equal(traces[0].nodes[0].error,'duplicate')
    assert.equal(traces.flatMap(t=>t.nodes).filter(n=>n.agent==='MCP').length,1)
    const exit=once(service,'exit',{signal:AbortSignal.timeout(10000)})
    await post({op:'shutdown'})
    assert.equal((await exit)[0],0)
    console.log('PASS · 服务提交后强制终止，重启重放保留 1 条回复和 1 次 MCP 调用，正常停服')
  }finally{
    await stop()
    rmSync(cwd,{recursive:true,force:true})
  }
}
