// Classic deferred script. Helpers from app.js are resolved only on user interaction.
function panelForm(title,build,save,action='保存'){
 const modal=el('dialog','','panel-form'),f=el('form'),msg=el('div','','form-error')
 f.append(el('h2',title))
 const collect=build(f)
 const foot=el('footer'),submit=el('button',action,'primary')
 foot.append(button('取消',null,()=>modal.close()),submit);f.append(msg,foot)
 modal.append(f);document.body.append(modal)
 modal.onclose=()=>modal.remove()
 f.onsubmit=async e=>{
   e.preventDefault()
   if(submit.disabled)return
   submit.disabled=true
   try{await save(await collect());modal.close()}catch(e){msg.textContent=e.message}
   finally{submit.disabled=false}
 }
 modal.showModal()
}
function field(parent,title,value='',limit=140,type='text'){
 const l=el('label',title),i=el('input')
 i.type=type;i.required=true;i.maxLength=limit;i.value=value;l.append(i);parent.append(l);return i
}
function download(name,body){
 const a=el('a')
 a.download=name;a.href=URL.createObjectURL(body)
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
async function fileBody(file,max=1048576){
 if(!file||!file.size||file.size>max)throw Error('请选择非空文件，最大 '+Math.floor(max/1024)+' KiB')
 return new Promise((resolve,reject)=>{
   const reader=new FileReader()
   reader.onload=()=>resolve(String(reader.result).split(',')[1])
   reader.onerror=()=>reject(Error('文件读取失败'))
   reader.readAsDataURL(file)
 })
}
async function evidence(id,hash){
 const r=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op:'file',id,value:hash})})
 if(!r.ok)throw Error('证据无法读取')
 const body=await r.blob()
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',await body.arrayBuffer()))
 if(Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('')!==hash)throw Error('文件完整性校验失败')
 return body
}
async function changeWork(op,payload){
 if(busy)throw Error('请等待当前操作结束')
 const position=section.scrollTop
 busy=true
 try{data=await api(op,payload);render();section.scrollTop=position}
 finally{busy=false}
}
const planActions={draft:'保存草案',approve:'批准计划',start:'开始',block:'暂停',resume:'恢复',submit:'提交证据',accept:'通过验收',reject:'退回'}
function roleRow(t){
 const row=el('article','','role-row')
 const label={Supervisor:'任务调度',Planner:'规划',Reviewer:'方案审核',Memory:'记忆筛选'}[t.role]||t.role
 const title=t.lane?'规划 · '+t.lane:label
 row.append(el('strong',title),el('small',t.role+' · '+t.model+' · '+(t.ms/1000).toFixed(2)+' 秒'))
 row.append(el('p',t.summary))
 const detail=el('details')
 detail.append(el('summary','调用明细'),el('small','第 '+t.start+' ms 启动 · 耗时 '+t.ms+' ms · '+money(t.units)))
 row.append(detail)
 return row
}
function chatReport(team){
 const box=el('details','','chat-team')
 box.append(el('summary','协作记录 · '+team.trace.length+' 次调用'))
 const report=el('div','','team-report')
 const branches=team.trace.filter(t=>t.lane)
 if(branches.length===2){
   const overlap=Math.max(0,Math.min(...branches.map(t=>t.start+t.ms))-Math.max(...branches.map(t=>t.start)))
   report.append(el('b','两份草案并行 · 重叠 '+overlap+' ms'))
 }
 for(const t of team.trace){
   report.append(roleRow(t))
 }
 box.append(report)
 const goals=data.workspace.items.filter(g=>!g.done&&!data.work.plans.some(p=>p.goal===g.id))
 if(team.specs.length&&goals.length)box.append(button('保存到目标',null,()=>{
   panelForm('保存为待批准草案',f=>{
     f.append(el('p','只列出尚无计划的目标。保存后可以调整步骤，批准前不会开始执行。'))
     const list=el('select')
     list.setAttribute('aria-label','选择目标')
     for(const g of goals)list.add(new Option(g.title+' · '+g.due,String(g.id)))
     f.append(list)
     return ()=>goals.find(g=>g.id===Number(list.value))
   },async g=>{
     await changeWork('plan',{id:g.id,value:{revision:0,action:'draft',expectedGoal:{title:g.title,due:g.due},specs:team.specs}})
     selectedGoal=g.id;archived=false;go('goals')
   },'保存草案')
 },'assist'))
 return box
}
function planView(g){
 const p=data.work.plans.find(x=>x.goal===g.id)
 const box=el('div','','plan')
 const title=el('div','','row heading')
 title.append(el('h3','执行计划'))
 const stale=p&&(p.due!==g.due||p.title!==g.title)
 const change=(action,index,extra={})=>changeWork('plan',{id:g.id,value:{revision:p?.revision||0,action,index,...extra}})
 const run=(action,i)=>change(action,i).catch(error)
 function report(team){
   const box=el('section','','team-report')
   box.append(el('b','协作记录 · '+team.trace.length+' 次调用 · '+money(team.units)))
   for(const item of team.trace){
     box.append(roleRow(item))
   }
   return box
 }
 async function collaborate(){
   if(busy)return
   busy=true
   let preview
   try{
     preview=await api('teamPreview',{id:g.id})
     const current=preview.goal
     if(current.title!==g.title||current.due!==g.due||current.revision!==(p?.revision||0))throw Error('目标已变化，请刷新页面')
   }catch(e){error(e);return}finally{busy=false}
   const cancel=new AbortController()
   let form
   panelForm('多 Agent 协作规划',f=>{
     form=f
     f.append(el('p',g.title+' · 截止 '+g.due),el('small','调度员分派任务，规划员编排步骤，审核员可退回一次。只生成预览。'))
     const fields=preview.facts.map(fact=>{
       const label=el('label','','opt'),input=el('input')
       input.type='checkbox'
       label.append(input,el('span',fact.name+' · '+fact.value))
       return {label,input,fact}
     })
     f.append(el('h3',fields.length?'可选记忆':'未匹配到相关记忆，将跳过记忆筛选'))
     for(const item of fields)f.append(item.label)
     const cloud=el('input');cloud.type='checkbox'
     const mode=el('label','','opt')
     mode.append(cloud,el('b','本次使用千问协作'))
     if(data.configured)f.append(mode)
     f.append(el('p',data.configured?'默认离线模拟。勾选千问后，向百炼发送目标、日期、所选记忆及中间结果。Flash、Plus、Max 合计最多 6 次调用，按量计费。':'离线模拟 · 本地规则生成，不发送数据。'))
     return ()=>({share:cloud.checked,value:{goal:preview.goal,facts:fields.filter(x=>x.input.checked).map(x=>x.fact)}})
   },async request=>{
     const modal=form.closest('dialog')
     modal.addEventListener('close',()=>cancel.abort(),{once:true})
     const submit=form.querySelector('footer .primary')
     submit.textContent='协作中…'
     busy=true
     try{
       const {team,totals}=await api('team',{id:g.id,...request},AbortSignal.any([cancel.signal,AbortSignal.timeout(130000)]))
       data.totals=totals
       if(!modal.open)return
       if(team.specs.length)editor(team.specs,team)
       else panelForm('协作未通过',f=>{
         f.append(el('p',team.reason),report(team))
         return ()=>null
       },()=>{},'关闭')
     }finally{busy=false;submit.textContent='生成预览'}
   },'生成预览')
 }
 function editor(specs,team){
   panelForm('编排执行步骤',f=>{
     if(team)f.append(report(team))
     f.append(el('p','依赖填前序编号，用逗号分开。保存后重新审批。未完成步骤将重置，未改变的已验收步骤可保留，旧证据仍可查阅。'))
     const rows=[]
     function add(s={}){
       if(rows.length>=16)return
       const row=el('div','','spec')
       const name=field(row,'步骤 '+(rows.length+1),s.title)
       const check=field(row,'验收材料',s.criterion,240)
       const deps=field(row,'依赖编号',(s.requires||[]).join(','))
       deps.required=false
       rows.push({row,name,check,deps})
       holder.append(row)
     }
     const holder=el('div')
     specs.forEach(add)
     f.append(holder,button('添加步骤','plus',()=>add()),button('移除末项',null,()=>{if(rows.length>1)rows.pop().row.remove()}))
     return ()=>rows.map(r=>({title:r.name.value,criterion:r.check.value,requires:r.deps.value.trim()?r.deps.value.split(/[,，]/).map(Number):[]}))
   },specs=>change('draft',undefined,{specs,expectedGoal:{title:g.title,due:g.due}}),'保存草案')
 }
 if(!g.done){
   if(p)title.append(button('调整计划','new',()=>editor(p.tasks)))
   else title.append(button('本地拆解','plus',()=>run('draft'),'primary'))
   title.append(button('多 Agent 协作',null,collaborate,'assist'))
   if(data.configured)title.append(button('千问拆解',null,async e=>{
     if(busy||!confirm('单次调用千问 Flash，仅发送目标名称，按量计费。生成草案后由你审核。\n'+g.title))return
     busy=true;e.currentTarget.disabled=true
     const btn=e.currentTarget
     try{
       const result=await api('assist',{name:'plan',share:true,id:g.id,value:g.title})
       data.totals=result.totals;editor(result.advice.specs)
     }catch(e){error(e)}finally{busy=false;btn.disabled=false}
   }))
 }
 box.append(title)
 if(!g.done&&!p)for(const s of data.skills.filter(s=>s.approved)){
   box.append(button('套用 · '+s.name,null,()=>changeWork('useSkill',{id:g.id,value:s.id}).catch(error)))
 }
 if(!p){box.append(el('p','拆解目标，再按依赖逐步提交证据。创建计划后需要验收全部步骤才能完成目标。'));return box}
 const done=p.tasks.filter(t=>t.stage==='done').length
 box.append(el('small','已验收 '+done+' / '+p.tasks.length+'　·　检查点 '+p.revision))
 const progress=el('progress');progress.max=p.tasks.length;progress.value=done;box.append(progress)
 if(stale)box.append(el('p','目标已调整，请重新编排并批准计划。','form-error'))
 else if(!p.approved)box.append(button('批准计划','check',()=>run('approve'),'primary'))
 const files=data.work.files.filter(f=>f.goal===g.id)
 p.tasks.forEach((t,i)=>{
   const row=el('div','','task')
   const ready=t.requires.every(n=>p.tasks[n-1].stage==='done')
   const stage={pending:ready?'就绪':'等待依赖',running:'进行中',blocked:'已暂停',review:'待验收',done:'已验收'}[t.stage]
   const head=el('div','','row')
   head.append(el('b',(i+1)+'. '+t.title),el('span',p.approved?stage:'草案','due'))
   row.append(head,el('small',t.due+'　·　'+(t.requires.length?'依赖 '+t.requires.join('、'):'无依赖')),el('p','验收材料　'+t.criterion))
   if(t.reason)row.append(el('div','最近反馈　'+t.reason))
   if(t.artifact){
     const name=files.find(x=>x.hash===t.artifact)?.label
     row.append(button('查看证据 · '+name,null,async()=>{
       try{download(name+'.bin',await evidence(g.id,t.artifact))}catch(e){error(e)}
     }),el('small','SHA-256 '+t.artifact,'hash'))
   }
   if(!g.done&&p.approved&&!stale){
     const control=(action,fn)=>row.append(button(planActions[action],null,fn||(()=>run(action,i))))
     function reason(action){
       panelForm(planActions[action],f=>{
         const input=field(f,'原因及下一步','',500);return ()=>input.value
       },reason=>change(action,i,{reason}))
     }
     if(t.stage==='pending'&&ready)control('start')
     if(t.stage==='running'){
       control('block',()=>reason('block'))
       row.append(button('交接给 Codex',null,()=>codingForm(g.id,i)))
       control('submit',()=>panelForm('提交验收材料',f=>{
         f.append(el('p',t.criterion),el('small','仅在本机保存，不执行文件。文件不超过 1 MiB。'))
         const input=field(f,'选择文件','',200,'file')
         input.required=!files.length
         const select=el('select')
         select.add(new Option('或选择本目标已有证据',''))
         for(const a of files)select.add(new Option(a.label+' · '+a.hash.slice(0,8),a.hash))
         if(files.length)f.append(select)
         return async()=>{
           const file=input.files[0]
           if(file)return {file:file.name,content:await fileBody(file)}
           if(!select.value)throw Error('请选择证据')
           return {artifact:select.value}
         }
       },v=>change('submit',i,v),'提交审核'))
     }
     if(t.stage==='blocked')control('resume')
     if(t.stage==='review'){
       control('accept',()=>{if(confirm('已人工核对文件符合「'+t.criterion+'」？程序仅验证文件完整性。'))run('accept',i)})
       control('reject',()=>reason('reject'))
     }
   }
   box.append(row)
 })
 const log=el('details');log.append(el('summary','执行记录与历史证据'))
 for(const e of data.work.events.filter(x=>x.goal===g.id))log.append(el('div',e.stamp+' · '+(e.step>=0?'步骤 '+(e.step+1)+' · ':'')+planActions[e.action]))
 for(const a of files)log.append(button(a.label+' · '+a.hash.slice(0,8),null,async()=>{
   try{download(a.label+'.bin',await evidence(g.id,a.hash))}catch(e){error(e)}
 }))
 box.append(log)
 if(p.approved&&!stale&&done===p.tasks.length&&done<16)box.append(button('复盘为技能','plus',()=>panelForm('保存候选技能',f=>{
   f.append(el('p','复用步骤和验收标准，并把反馈加为最后的复核步骤。请先检查其中的个人信息。'))
   const name=field(f,'技能名称','',80),feedback=field(f,'下次还要检查什么？','',240)
   return ()=>({id:g.id,name:name.value,value:feedback.value})
 },params=>changeWork('skill',params),'保存候选')))
 for(const s of data.skills.filter(s=>s.goal===g.id)){
   const item=el('details')
   item.append(el('summary',s.name+(s.approved?' · 已通过回归':' · 待审核')))
   for(const t of s.specs)item.append(el('div',t.title+' · '+t.criterion))
   if(!s.approved)item.append(button('审核通过并运行回归',null,()=>changeWork('approveSkill',{id:s.id}).catch(error)))
   box.append(item)
 }
 return box
}

function runButton(r){
 return button('查看原始记录 · '+r.run,null,async()=>{
   try{
     const result=await api('researchRead',{value:r.hash})
     panelForm('本地实验快照',f=>{
       f.append(el('small',r.hash,'hash'),el('pre',result.body))
       return ()=>result.body
     },body=>download('run.json',new Blob([body],{type:'application/json'})),'下载快照')
   }catch(e){error(e)}
 })
}
function researchPage(box){
 section.scrollTop=0
 box.append(el('h3','本地笔记'),el('p','在聊天框输入「查资料 关键词」检索原文，始终在本机处理。'))
 box.append(button('添加笔记','plus',()=>panelForm('添加本地笔记',f=>{
   const input=field(f,'选择 UTF-8 格式的 .txt 或 .md · 最大 256 KiB','',200,'file')
   input.accept='.txt,.md'
   return async()=>({name:input.files[0].name,value:await fileBody(input.files[0],262144)})
 },params=>changeWork('document',params),'导入')))
 for(const d of data.documents){
   const row=el('div','','row')
   row.append(el('span',d.name+' · '+d.hash.slice(0,12),'hash'),button('移除',null,()=>{
     if(confirm('移除本地副本？原文件和聊天中的引用会保留。'))act('removeDocument',{value:d.hash})
   }))
   box.append(row)
 }
 box.append(el('h3','实验记录'))
 box.append(el('p','导入 RunReview 的 run.json，保留本地快照。最近三次实验会出现在离线简报中。'))
 box.append(button('导入实验','plus',()=>panelForm('导入实验记录',f=>{
   const input=field(f,'选择 run.json · 最大 1 MiB','','200','file')
   input.accept='.json'
   return ()=>fileBody(input.files[0])
 },value=>changeWork('researchImport',{value}),'导入'),'primary'))
 const query=field(box,'筛选项目、运行编号或指标')
 query.required=false
 const list=el('div','','plan')
 box.append(list)
 function filter(){
   list.replaceChildren()
   for(const r of data.runs){
     if(!JSON.stringify(r).toLowerCase().includes(query.value.trim().toLowerCase()))continue
     const row=el('div','','task')
     row.append(el('small',r.stamp+' · '+r.project),el('h3',r.run),el('p',r.metrics.map(m=>m.key+' = '+m.value).join('　')))
     row.append(runButton(r))
     const goals=data.workspace.items.filter(g=>!g.done)
     if(goals.length)row.append(button('关联目标',null,()=>panelForm('添加为目标证据',f=>{
       const pick=el('select')
       for(const g of goals)pick.add(new Option(g.title,g.id))
       f.append(pick,el('p','关联后，在进行中的步骤点击「提交证据」即可选用。'))
       return ()=>Number(pick.value)
     },async id=>{await changeWork('researchLink',{id,value:r.hash});selectedGoal=id;archived=false;go('goals')},'关联')))
     list.append(row)
   }
   if(!list.childElementCount)list.append(el('small',data.runs.length?'没有匹配的实验。':'还没有实验记录。'))
 }
 query.oninput=filter;filter()
}

async function codingForm(id,index){
 try{
   const {body}=await api('handoff',{id,value:index})
   panelForm('Codex 任务交接',f=>{
     f.append(el('pre',body),button('下载任务单',null,()=>download('obrit-task.md',new Blob([body]))),
       el('p','请手动交接。返回后填入原任务单的指纹，Pi 将在本地核对统计并保存证据。不会执行代码或证明测试真实性。'))
     const token=field(f,'任务指纹','',64)
     const patch=field(f,'代码变更 · .diff','',200,'file')
     const tests=field(f,'Node 测试报告 · .tap','',200,'file')
     return async()=>{
       if(patch.files[0].size>160000||tests.files[0].size>120000)throw Error('变更最多 160 KB，报告最多 120 KB')
       return {index,token:token.value.trim(),diff:await patch.files[0].text(),tap:await tests.files[0].text()}
     }
   },async value=>{
     await changeWork('review',{id,value})
     error({message:'已核对报告格式。请在提交证据时选取变更记录并人工验收。'},true)
   },'核对并保存')
 }catch(e){error(e)}
}
