const $=s=>document.querySelector(s)
const paths={
 bell:'M5 10a7 7 0 1 1 14 0v4l2 3H3l2-3zM10 20q2 3 4 0',
 calendar:'M4 5h16v16H4zM4 10h16M8 3v4m8-4v4M8 14h3m2 0h3M8 17h3',
 tune:'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m6 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 new:'M12 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M10 14l1-4 8-8 3 3-8 8z',
 goals:'M21 12a9 9 0 1 1-9-9m5 9a5 5 0 1 1-5-5m0 5 9-9m-4 0v4h4',
 memory:'M8 3a5 5 0 0 0-4 8 5 5 0 0 0 3 9q5 3 5-3V7q0-5-4-4Zm8 0a5 5 0 0 1 4 8 5 5 0 0 1-3 9q-5 3-5-3V7q0-5 4-4ZM4 11h3m10 0h3M8 15q4 0 4 4m0-11q4 0 4-3',
 brief:'M3 5h18v15H3zM7 9h4v4H7zm8 0h2m-2 4h2M7 16.5h10',
 side:'M3 4h18v16H3zM9 4v16',send:'M12 20V4m-7 7 7-7 7 7',
 plus:'M5 12h14M12 5v14',trash:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-8 5v5m4-5v5',
 chat:'M21 11a9 8 0 1 1-17 4l-1 6 6-2',pin:'M5 5h14v11H5zM2 19h20',check:'M4 12l5 5L20 6'
}
function el(tag,text='',cls=''){
 const n=document.createElement(tag);n.className=cls;n.textContent=text;return n
}
function button(label,icon,click,cls='',compact=false){
 const b=el('button','',cls);b.type='button';b.title=label;b.setAttribute('aria-label',label)
 if(icon)b.innerHTML='<svg viewBox="0 0 24 24"><path d="'+paths[icon]+'"/></svg>'
 if(!compact)b.append(el('span',label))
 b.onclick=click;return b
}
let autoTeam=true
let historyThread=null,semanticThread=null
let model='',style='伙伴',share=false,controller
const money=units=>'¥'+(units/10000000).toFixed(7).replace(/0{0,3}$/,'')
const names={'':'本地模拟','qwen-flash':'Qwen Flash','qwen-plus':'Qwen Plus','qwen-max':'Qwen Max'}
let data,page='chat',thread=crypto.randomUUID(),busy=false,timer
const section=$('section'), dialog=$('dialog')
let disconnected=false,stopped=false
const reconnect='本地服务未连接。请双击 Obrit-UI.cmd，保留此窗口，连接恢复后重试。'
function connection(lost){
 disconnected=lost
 document.body.classList.toggle('disconnected',lost)
 const status=$('header .status')
 if(status)status.textContent=stopped?'服务已停止':lost?'本地服务已断开':data?.demo?'临时演示':model?names[model]+' · 云端':'离线模式'
 const problem=$('#problem')
 if(!lost && problem?.textContent===reconnect)
   problem.textContent='本地服务已恢复，请再次点击保存。'
}
async function api(op,params={},signal){
 let r,result
 try{
   r=await fetch('/api',{method:'POST',signal:signal||AbortSignal.timeout(op==='assist'||op==='ask'?40000:12000),headers:{'Content-Type':'application/json'},body:JSON.stringify({op,...params})})
   result=await r.json()
 }catch{
   if(signal?.aborted)throw Error(op==='ask'?'本机处理已停止。':'协作已停止，已发出的请求可能计费。')
   connection(true)
   throw Error(reconnect)
 }
 connection(false)
 if(!r.ok)throw Error(result.error)
 return result
}
function error(e,success=false){
 const bar=$('#error');bar.classList.toggle('success',success);bar.textContent=e.message==='Failed to fetch'?'连接中断，请重新打开 Obrit。':e.message
 bar.hidden=false;clearTimeout(timer);timer=setTimeout(()=>bar.hidden=true,4500)
}
async function act(op,params={},after=()=>{},signal){
 if(busy)return
 busy=true
 try{data=await api(op,params,signal);after();render()}catch(e){if(dialog.open)$('#problem').textContent=e.message;else error(e)}
 finally{busy=false}
}
function go(p,t=crypto.randomUUID()){
 if(busy)return
 page=p;thread=t;share=false;semanticThread=null;historyThread=null
 if(p==='goals'||p==='today')section.scrollTop=0
 if(matchMedia('(max-width:720px)').matches)document.body.classList.remove('show')
 render()
}
function ask(value){
 if(!value.trim()||busy)return
 if(model&&!/^查资料\s+/.test(value.trim()))return cloud(value)
 share=false
 const target=page==='chat'?thread:crypto.randomUUID()
 const input=$('.composer textarea')
 const local=new AbortController()
 const stop=button('停止处理',null,()=>local.abort(),'primary')
 const original=input?.placeholder
 const pending=setTimeout(()=>{if(input){input.setAttribute('aria-busy','true');input.placeholder='正在本机处理…';$('.composer .tools')?.append(stop)}},250)
 const draft=input?.value
 if(input){input.disabled=true;input.value=''}
 act('ask',{thread:target,value,autoTeam,requestId:crypto.randomUUID()},()=>{thread=target;page='chat';document.body.classList.remove('show')},AbortSignal.any([local.signal,AbortSignal.timeout(40000)]))
   .finally(()=>{clearTimeout(pending);stop.remove();if(input?.disabled){input.disabled=false;input.placeholder=original;input.removeAttribute('aria-busy');input.value=draft}})
}
function pick(label,keys,current,onchange){
 const select=el('select')
 select.setAttribute('aria-label',label)
 for(const key of keys)select.add(new Option(names[key]||key,key))
 select.value=current
 select.onchange=()=>onchange(select)
 return select
}
function settings(tools,send){
 const models=pick('切换模型',['',...data.models],model,s=>{
   if(s.value&&!model&&!confirm('启用阿里云百炼？默认只上传当前问题，按量计费。自动协作开启时，复杂规划会调用百炼 Plus、Flash、Max，最多 7 次，使用当前问题和已授权的相关记忆，不附带聊天历史。聊天历史和本地资料可分别开启。共享相关资料时会附带设置中已授权的称呼。刷新页面恢复离线。')){
     s.value='';return
   }
   model=s.value;share=false;semanticThread=null;historyThread=null
   const draft=$('textarea').value
   render()
   $('textarea').value=draft
   $('textarea').dispatchEvent(new Event('input'))
 })
 models.disabled=!data.configured
 if(models.disabled)models.title='离线演示或未导入密钥'
 tools.append(models)
 const panel=el('div','','chat-options')
 panel.id='chat-options'
 panel.hidden=true
 const toggle=button('对话设置','tune',()=>{
   panel.hidden=!panel.hidden
   toggle.setAttribute('aria-expanded',String(!panel.hidden))
 },'chat-toggle')
 toggle.setAttribute('aria-controls',panel.id)
 toggle.setAttribute('aria-expanded','false')
 panel.onkeydown=e=>{
   if(e.key==='Escape'){toggle.click();toggle.focus()}
 }
 const option=(title,select)=>{
   const row=el('label',title)
   row.append(select)
   panel.append(row)
 }
 const status=el('small','','chat-permissions')
 status.setAttribute('role','status')
 function summary(){
   const flags=[]
   if(!autoTeam)flags.push('单 Agent')
   if(model&&historyThread===thread)flags.push('本会话带历史')
   if(model&&semanticThread===thread)flags.push('本会话千问检索')
   else if(model&&share)flags.push('仅本轮共享资料')
   status.textContent=flags.join(' · ')
   status.hidden=!flags.length
 }
 panel.onchange=summary
 if(model){
   const persona=pick('对话风格',data.styles,style,s=>style=s.value)
   persona.title='临时风格，刷新后恢复助手设置'
   const modes=['不共享资料','仅本轮共享','本会话千问检索']
   const access=pick('记忆与目标共享',modes,modes[semanticThread===thread?2:share?1:0],s=>{
     const semantic=s.value===modes[2]
     if(semantic&&!confirm('本会话开启千问向量检索？每次云端提问会向百炼发送问题及最多 9 条尚未缓存的有效个人记忆（可能包括与本次问题无关的记忆），按量计费。聊天模型会获得最多 5 条相关记忆和 3 个匹配目标，工具仅可读取这些目标的最新进度。向量缓存在本机，可在数据与用量清除。切换会话或刷新后关闭。')){
       s.value=modes[share?1:0];return
     }
     semanticThread=semantic?thread:null
     share=s.value===modes[1]
   })
   access.title='仅本轮共享使用本地检索，提供最多 5 条相关记忆，会提供最多 3 个匹配目标及最新进度。如已授权称呼，也会随相关资料发送。'
   const historyModes=['不带历史','本会话带历史']
   const historyAccess=pick('云端聊天历史',historyModes,historyModes[Number(historyThread===thread)],s=>{
     const enable=s.value===historyModes[1]
     if(enable&&!confirm('向百炼发送本会话最近最多 6 轮可回放的云端问答？历史原文可能含个人信息，即使未开启记忆共享也会发送。切换会话、模型或刷新后关闭。')){
       s.value=historyModes[0];return
     }
     historyThread=enable?thread:null
   })
   option('回复风格',persona)
   option('聊天历史',historyAccess)
   option('记忆与目标',access)
 }
 const route=pick('任务调度',['自动协作','单 Agent'],autoTeam?'自动协作':'单 Agent',s=>{autoTeam=s.value==='自动协作'})
 route.title='仅复杂规划启动双方案并行。离线为模拟，云端使用千问系列，最多 7 次调用。'
 option('任务调度',route)
 panel.append(el('small',model?'默认不附带历史或个人资料。自动协作处理复杂计划时最多调用 7 次，按量计费。':'自动协作会为复杂计划模拟两种方案，简单问题直接回答。'))
 summary()
 tools.append(toggle,panel,send,status)
}
function turnInfo(m){
 if(!m.meta)return el('small','离线 · 本地处理','info')
 const t=JSON.parse(m.meta)
 if(t.research)return el('small','RunReview 公开样例 · 本机处理'+(t.team?' · 双方案离线模拟':'')+' · ¥0','info')
 if(t.team)return el('small',(t.cloud?'千问协作':'离线模拟')+' · 双方案并行 · '+(t.team.elapsed/1000).toFixed(2)+' 秒 · '+money(t.units),'info')
 return el('small',[names[t.model],t.style,...(t.historyTurns===undefined?[]:['历史 '+t.historyTurns+' 轮',...(t.sharedNames?['已带称呼']:[])]),...(t.semanticStatus?[t.semanticStatus+' · '+t.embeddingTokens+' tokens']:[]),...(t.usedMemory?['已参考 '+([...(t.sources||[]).map(s=>s.name),...(t.goalRefs||[]).map(id=>'目标 #'+id)].join('、')||'相关记忆')]:[]),...t.tools.map(()=> '读取目标进度'),
   '输入 '+t.sent+' / 输出 '+t.received+' tokens','估算 '+money(t.units)].join('  ·  '),'info')
}
async function cloud(value){
 busy=true
 if(page!=='chat')thread=crypto.randomUUID()
 page='chat';document.body.classList.remove('show')
 const semantic=semanticThread===thread,allowed=share||semantic;share=false
 render()
 section.classList.remove('empty')
 $('.wrap img')?.remove();$('.wrap h1')?.remove()
 let log=$('.log')
 if(!log){log=el('div','','log');section.prepend(log)}
 const status=el('small','正在分派请求…','info'),out=el('div','','reply')
 log.append(el('div',value,'question'),el('b',data.identity.assistant),status,out)
 log.scrollTop=log.scrollHeight
 controller=new AbortController()
 const stop=button('停止生成',null,()=>controller.abort(),'primary')
 $('.tools').replaceChildren(el('small',names[model]+' · '+style),stop)
 $('.quick').hidden=true
 $('textarea').disabled=true
 let problem='',done=false,outText=''
 try{
   const r=await fetch('/api',{method:'POST',signal:controller.signal,headers:{'Content-Type':'application/json'},
     body:JSON.stringify({op:'cloud',requestId:crypto.randomUUID(),autoTeam,model,thread,style,share:allowed,includeHistory:historyThread===thread,semantic,value})})
   if(!r.ok)throw Error((await r.json()).error)
   const reader=r.body.pipeThrough(new TextDecoderStream()).getReader()
   let buffer=''
   while(true){
     const chunk=await reader.read()
     if(chunk.done)break
     buffer+=chunk.value
     const lines=buffer.split('\n');buffer=lines.pop()
     for(const line of lines){
       const event=JSON.parse(line)
       if(event.error)throw Error(event.error)
       if(event.start)status.textContent='正在生成…'
       if(event.active?.length)status.textContent='协作中 · '+event.active.map(r=>({Supervisor:'分派任务',Memory:'筛选记忆',Planner:'重新规划',Reviewer:'审核草案'})[r]||r).join(' ＋ ')
       if(event.tool)status.textContent='正在读取目标和相关记忆…'
       if(event.delta){outText+=event.delta;formatReply(out,outText);log.scrollTop=log.scrollHeight}
       if(event.done)done=true
     }
   }
   if(!done)throw Error('连接中断，未收到完整答复。')
 }catch(e){problem=controller.signal.aborted?'已停止，已发出的请求可能计费。':e.message}
 finally{
   try{data=await api('state')}catch{problem='请检查本地服务是否仍在运行。'}
   busy=false;render()
   if(problem){
     error(Error(problem));$('textarea').value=value;$('textarea').dispatchEvent(new Event('input'))
   }
 }
}
let selectedGoal=null,archived=false
const actions={
 revise:['编辑目标',['目标名称','截止日期']],step:['设置下一步',['下一步行动（留空可清除）']],reopen:['重新开始这个目标？',[]],
 add:['新建目标',['目标名称','截止日期']],note:['记录进度',['最新进度']],
 remember:['保存记忆',['记忆名称','记忆内容']],done:['确认完成这个目标？',[]],
 forget:['删除这条记忆及其历史版本？',[]],delete:['删除这段会话？',[]]
}
function edit(op,item={}){
 if(busy)return
 const [title,labels]=actions[op]
 $('h2').textContent=title
 const fields=$('#fields');fields.replaceChildren()
 labels.forEach((label,i)=>{
   const wrap=el('label',label),input=el('input')
   input.name=['add','revise'].includes(op)&&i?'due':op==='remember'&&!i?'name':'value'
   input.required=op!=='step';input.maxLength=op==='step'?500:3000
   if(input.name==='due'){input.type='date';input.value=item.due||data.date}
   else input.value=item[input.name]||''
   if(input.name==='name'&&item.name)input.readOnly=true
   wrap.append(input);fields.append(wrap)
 })
 if(op==='remember'){
   const select=pick('记忆分类',data.memory.kinds,item.kind||'偏好',()=>{})
   select.name='kind'
   const expiry=el('input');expiry.type='date';expiry.name='expires';expiry.min=data.date
   expiry.value=item.expires>=data.date?item.expires:''
   const typeLabel=el('label','分类'),expiryLabel=el('label','有效至（含当天，留空长期有效）')
   typeLabel.append(select);expiryLabel.append(expiry)
   const warning=el('small','','notice')
   const sync=()=>{
     const prev=currentMemory(fields.querySelector('[name=name]').value.trim())
     warning.textContent=prev?'原内容「'+prev.value+'」。保存后旧版仅供查看，所有会话的旧云端问答将停止自动回放。':'确认后保存在本机，可随时修改或删除。'
   }
   fields.querySelector('[name=name]').oninput=sync
   fields.append(typeLabel,expiryLabel,warning);sync()
 }
 if(!labels.length)fields.append(el('p',item.title||item.name||'删除后无法恢复。'))
 if(op==='forget')fields.append(el('small','会清除所有版本和同名候选。原会话仍可查看，旧云端问答将停止自动回放。'))
 const problem=el('div');problem.id='problem';fields.append(problem)
 $('footer .primary').textContent=labels.length?'保存':'确认'
 $('#editor').onsubmit=e=>{
   e.preventDefault()
   const payload={...item,...Object.fromEntries(new FormData(e.target))}
   if(op==='remember')payload.expected=currentMemory(payload.name.trim())?.version||0
   act(op,payload,()=>{
     if(op==='remember')error(Error('记忆已保存'),true)
     dialog.close()
     if(op==='done'||op==='reopen'){
       archived=op==='done'
       page='goals';selectedGoal=item.id
     }
     if(op==='add'){
       page='goals';share=false;selectedGoal=null;archived=false
       error(Error(data.created?'目标已保存':'该目标已在列表中，未重复创建。'),true)
     }
   })
 }
 dialog.showModal()
}
$('#cancel').onclick=()=>dialog.close()
function render(){
 const threads=new Map()
 for(const m of data.history)if(!threads.has(m.thread))threads.set(m.thread,m.question)
 $('nav').replaceChildren(button('新会话','new',()=>go('chat'),'compose'),
 button('今天','calendar',()=>act('state',{},()=>{page='today';thread=crypto.randomUUID();share=false;document.body.classList.remove('show')}),page==='today'?'active':''),
 button('今日简报','brief',()=>ask('生成今日简报')),
 button('资料与实验','chat',()=>go('research'),page==='research'?'active':''),
 button('我的目标','goals',()=>{selectedGoal=null;archived=false;go('goals')},page==='goals'?'active':''),
 button('记忆','memory',()=>act('state',{},()=>{page='memory';thread=crypto.randomUUID();share=false;document.body.classList.remove('show')}),page==='memory'?'active':''))
 paintBadge()
 const notices=data.memory.candidates.length+(data.memory.alerts?.length||0)
 if(notices)$('nav [aria-label="记忆"]').append(el('b',notices,'count'))
 const recent=$('#recent');recent.replaceChildren()
 if(!threads.size)recent.append(el('p','还没有会话','muted'))
 for(const id of new Set(data.history.map(m=>m.thread).reverse())){
   recent.append(button(threads.get(id),'chat',()=>go('chat',id),thread===id?'active':''))
 }
 $('#local').replaceChildren(button('执行记录','calendar',()=>go('traces'),page==='traces'?'active':''),button('助手设置','tune',()=>openIdentity(false)),button('数据与用量','pin',()=>go('local')))
 const title=({traces:'执行记录',research:'资料与实验',today:'今天',chat:threads.get(thread)||'新会话',goals:'我的目标',memory:'记忆',local:'数据与用量'})[page]
 const header=$('header')
 header.replaceChildren(button('切换侧栏','side',()=>document.body.classList.toggle(matchMedia('(max-width:720px)').matches?'show':'hide'),'',true),el('strong',title))
 if(threads.has(thread))header.append(button('删除会话','trash',()=>edit('delete',{thread}),'',true))
 header.append(el('span',data.demo?'临时演示':model?names[model]+' · 云端':'离线模式','status'))
 connection(disconnected)
 section.replaceChildren();section.className=''
 if(page==='chat')return chat()
 const box=el('div','','list')
 section.append(box);box.append(el('h1',title))
 if(page==='goals'||page==='today'){goalPage(box);section.scrollTop=0;return}
 if(page==='traces')return tracePage(box)
 if(page==='research')return researchPage(box)
 if(page==='local'){
   box.append(el('p','Obrit 使用本机 SQLite 数据库保存目标、偏好和会话。默认离线。选择千问后默认只发送当前问题。历史单独开启，最多 6 轮合计 9000 字符。共享相关资料时可发送已授权的称呼、匹配记忆和目标进度。'),
    el('h3','百炼 · '+(data.configured?'本机已配置密钥':'未配置')),
    el('p','累计输入 '+data.totals.sent+' / 输出 '+data.totals.received+' tokens'),
    el('p','估算与预留 '+money(data.totals.units)+' / ¥'+data.limit/10000000+'　未结算 '+data.totals.pending+' 次'),
    el('small','按北京非思考模式标价估算，未扣除优惠。未收到用量的请求保留预估上限。以百炼账单为准。删除会话不重置累计用量。'),
    el('p','千问向量缓存 · '+data.vectorCount+' 条'),
    el('small','text-embedding-v4 · 512 维。仅在聊天中选择「本会话千问检索」后使用，按每百万输入 tokens 0.5 元估算，计入总额。'),
    button('清除向量缓存',null,()=>{if(confirm('仅清除本地向量，下次启用千问检索会重新计费。'))act('clearVectors')}),
    el('p','数据位置　.obrit/journal.db'),
    el('p','删除记忆不会清除会话里已经显示的内容。打开对应会话，点击顶部的删除按钮可以清除记录。'),
    el('small','Obrit · Pi Agent Core · 混合检索'))
   if(data.desktop)box.append(button('停止本地服务',null,async()=>{
     if(busy||!confirm('停止后所有 Obrit 窗口都会断开。可双击 Obrit-UI.cmd 重新启动。'))return
     try{await api('shutdown');stopped=true;connection(true)
       box.replaceChildren(el('h1','本地服务已停止'),el('p','可以关闭窗口了。双击 Obrit-UI.cmd 可重新打开。'))
     }catch(e){error(e)}
   },'shutdown'))
   return
 }
 memoryPage(box)
}
function currentMemory(name){
 return data.memory.versions.find(v=>v.name===name)
}
function sourceLink(item){
 if(!item.source)return el('small','手动记录或来源已删除')
 return button('查看原话','chat',()=>{
   go('chat',item.thread)
   requestAnimationFrame(()=>{
     const source=document.getElementById('message-'+item.source)
     if(source){source.classList.add('highlight');source.scrollIntoView({block:'center'})}
   })
 },'source')
}
function suggestions(parent,items,inChat=false){
 if(inChat&&data.memory.mode==='智能'){
   for(const c of items.filter(c=>c.ask)){
     const prev=currentMemory(c.name)
     const line=el('div','','auto-memory clarify')
     line.append(el('span',prev?'要把'+c.name+'从「'+prev.value+'」改为「'+c.value+'」吗？':'要记住'+c.name+'「'+c.value+'」吗？'))
     const decide=async yes=>{
       const draft=$('.composer textarea')?.value
       if(yes)await act('remember',{name:c.name,value:c.value,kind:c.kind,expires:c.until,expected:prev?.version??0,proposal:c.id},()=>error(Error('已记住'+c.name+' · '+c.value),true))
       else await act('dismiss',{id:c.id})
       const input=$('.composer textarea')
       if(input&&draft&&!input.value){input.value=draft;input.dispatchEvent(new Event('input'))}
     }
     line.append(button(prev?'更新':'记住',null,()=>decide(true)),button(prev?'保留原值':'不用',null,()=>decide(false)))
     parent.append(line)
   }
   return
 }
 const fresh=items.filter(c=>!currentMemory(c.name))
 for(let i=0;i<fresh.length;i+=100){
   const batch=fresh.slice(i,i+100)
   const card=el('article','','suggestion batch')
   const selected=new Set(batch.map(c=>c.id))
   const save=button('记住', 'check',async()=>{
     const draft=$('.composer textarea')?.value
     const value=[...selected]
     await act('acceptNew',{value},()=>error(Error('已记住 '+value.length+' 条信息'),true))
     const input=$('.composer textarea')
     if(input&&draft&&!input.value){input.value=draft;input.dispatchEvent(new Event('input'))}
   },'primary')
   function refresh(){
     const label='记住选中项（'+selected.size+'）'
     save.querySelector('span').textContent=label
     save.title=label;save.setAttribute('aria-label',label);save.disabled=!selected.size
   }
   card.append(el('small','待确认 · 未选中的内容保留待处理'))
   for(const c of batch){
     const row=el('div','','fact-row'),label=el('label'),check=el('input')
     check.type='checkbox';check.checked=true
     check.onchange=()=>{if(check.checked)selected.add(c.id);else selected.delete(c.id);refresh()}
     label.append(check,el('strong',c.name),el('span',c.value))
     row.append(label)
     if(!inChat)row.append(sourceLink(c))
     row.append(button('编辑',null,()=>edit('remember',{proposal:c.id,name:c.name,value:c.value,kind:c.kind})),
       button('忽略',null,()=>act('dismiss',{id:c.id})))
     card.append(row)
   }
   refresh();card.append(save);parent.append(card)
 }
 for(const item of items)if(currentMemory(item.name))parent.append(suggestion(item,inChat))
}
function suggestion(item,inChat=false){
 const card=el('article','','suggestion')
 const previous=currentMemory(item.name)
 card.append(el('small',(previous?'与已有记忆不同，原值仍生效 · ':'待确认 · ')+item.kind),el('b',item.name))
 if(previous)card.append(el('div','原内容　'+previous.value,'muted'))
 card.append(el('p',(previous?'新内容　':'')+item.value))
 card.append(button(previous?'核对更新':'确认记忆','check',()=>edit('remember',{
   proposal:item.id,name:item.name,value:item.value,kind:item.kind,expires:previous?.expires
 }),'primary'),button('忽略',null,()=>act('dismiss',{id:item.id})))
 if(!inChat)card.append(sourceLink(item))
 return card
}
function memoryPage(box){
 const {versions,candidates}=data.memory
 const heading=el('div','','row heading')
 heading.append(box.querySelector('h1'),button('添加记忆','plus',()=>edit('remember'),'primary'))
 box.classList.add('goals','memories')
 box.append(el('small','聊天里输入「查记忆 求职」查看匹配依据，输入「回顾 实验」追溯任务和技能。'))
 const modes=el('div','','memory-modes')
 const descriptions={
   智能:'明确的信息自动保存，同一城市不会重复记录。云端模式可由所选模型判断求职意向。重要冲突会先询问，其他待核对项留在这里。',
   谨慎:'新信息先列为候选，你确认后才会保存。',
   手动:'只有以「记住」开头的消息才会触发记忆。也可点击「添加记忆」。'
 }
 for(const mode of data.memory.modes){
   const b=button(mode+'模式',null,()=>act('memoryMode',{value:mode}))
   b.setAttribute('aria-pressed',String(mode===data.memory.mode))
   modes.append(b)
 }
 box.append(heading,modes,el('p',descriptions[data.memory.mode]))
 const alerts=data.memory.alerts||[]
 if(alerts.length){
   const note=el('article','','suggestion')
   note.append(el('b','已记住 · 可能影响任务安排'),el('small','这些信息已生效，无需确认。'))
   for(const v of versions.filter(v=>alerts.includes(v.version))){
     note.append(el('p',v.name+' · '+v.value+'　有效至 '+v.expires))
   }
   note.append(button('知道了',null,()=>act('ackMemory',{value:alerts})))
   box.append(note)
 }
 for(const skill of data.skills.filter(s=>!s.approved&&s.name.startsWith('重复流程 · '))){
   const card=el('article','','suggestion')
   card.append(el('b','发现两次相同的验收流程'),el('p',skill.name),
     button('查看候选技能',null,()=>{selectedGoal=skill.goal;archived=true;go('goals')}))
   box.append(card)
 }
 suggestions(box,candidates)
 const search=el('input');search.placeholder='搜索记忆名称、分类或内容';search.type='search';search.setAttribute('aria-label','搜索记忆')
 const results=el('div')
 box.append(search,results)
 function filter(){
   results.replaceChildren()
   const term=search.value.trim().toLowerCase()
   const grouped=new Map()
   for(const v of versions){
     if(!grouped.has(v.name))grouped.set(v.name,[])
     grouped.get(v.name).push(v)
   }
   for(const [name,history] of grouped){
     const v=history[0]
     if(![name,v.kind,v.value].some(t=>t.toLowerCase().includes(term)))continue
     const row=el('article')
     const expired=v.expires&&v.expires<data.date
     const tag=expired?'已过期 · '+v.expires:v.expires?'有效至 '+v.expires:'长期有效'
     row.append(el('b',name),el('small',v.kind+' · '+tag,expired?'due soon':'due'),el('p',v.value),
       button('编辑','new',()=>edit('remember',{name,value:v.value,kind:v.kind,expires:v.expires})),
       sourceLink(v),button('删除','trash',()=>edit('forget',{name})))
     if(v.undo)row.append(button('撤销',null,()=>act('undoMemory',{value:v.undo})))
     const details=el('details')
     details.append(el('summary','版本记录 · '+history.length))
     for(const h of history){
       const line=el('div','','version')
       line.append(el('small',h.stamp+' · '+h.kind),el('div',h.value),sourceLink(h))
       details.append(line)
     }
     row.append(details);results.append(row)
   }
   if(!results.children.length)results.append(el('p',term?'没有匹配的记忆。':'还没有确认的记忆。试着告诉我「我的研究方向是流量分类」。'))
 }
 search.oninput=filter;filter()
}
async function singleAnalysis(btn,name,id,value){
 if(busy)return
 const preview=name==='extract'?value:value.map(g=>g.title+' · '+g.due+(g.important?' · 重要':'')).join('\n')
 if(!confirm('单次调用千问 Flash，按量计费。'+(name==='extract'?'仅发送以下这条消息，明确的新信息按记忆模式处理。':'仅发送今天日期与以下目标的编号、标题、截止日和重要标记。')+'\n\n'+preview))return
 const draft=$('textarea')?.value
 const label=btn.textContent
 btn.disabled=true;btn.textContent='正在分析…'
 await act('assist',{share:true,name,id,value},()=>{
   const a=data.advice
   error(Error((name==='pick'?'本次建议已标出':a.count?'已处理 '+a.count+' 条记忆':'没有新的可核对记忆')+' · 估算 '+money(a.units)),true)
 })
 if(btn.isConnected){btn.disabled=false;btn.textContent=label}
 if(draft&&$('textarea')){$('textarea').value=draft;$('textarea').dispatchEvent(new Event('input'))}
}
function paintBadge(){
 const today=$('nav [aria-label="今天"]')
 today?.querySelector('.count')?.remove()
 const count=data.inbox.items.filter(g=>g.highlight).length
 if(count&&!data.inbox.paused)today?.append(el('b',count,'count'))
}
function reminderPanel(){
 const panel=el('div','','reminders')
 const details=el('details'),summary=el('summary','提醒设置')
 const form=el('form','','policy')
 const {policy}=data.inbox
 const enable=el('input');enable.type='checkbox';enable.checked=policy.enabled
 const on=el('label','工作台提醒');on.prepend(enable)
 const adaptive=el('input');adaptive.type='checkbox';adaptive.checked=!!policy.adaptive
 const mode=el('label','分级提醒');mode.prepend(adaptive)
 form.append(on,mode)
 for(const [name,label] of [['start','免打扰开始'],['end','结束']]){
   const field=el('input'),group=el('label',label)
   field.type='time';field.name=name;field.value=policy[name];field.required=true
   group.append(field);form.append(group)
 }
 const save=el('button','保存设置','primary')
 save.type='submit';form.append(save)
 form.onsubmit=e=>{
   e.preventDefault()
   act('policy',{value:{...Object.fromEntries(new FormData(form)),enabled:enable.checked,adaptive:adaptive.checked}},
     ()=>error(Error('提醒设置已保存'),true))
 }
 details.append(summary,form,el('small','上海时间，起止相同表示全天可提醒。分级模式会折叠近 7 天已推迟至少两次的普通明日目标。今天截止、逾期和重要目标仍保留。'))
 const head=el('div','','row heading')
 head.append(el('b','到期提醒'),details)
 panel.append(head)
 const list=el('div','','alerts')
 panel.append(list)
 paintAlerts(list)
 return panel
}
function paintAlerts(list){
 const {policy,items,paused,delayed}=data.inbox
 list.replaceChildren()
 if(!policy.enabled){list.append(el('small','工作台提醒已关闭。'));return}
 if(paused)list.append(el('small','免打扰中，'+policy.end+' 后恢复侧栏提醒。'))
 if(!items.length)list.append(el('p',delayed?'目前没有新提醒，已处理或推迟 '+delayed+' 条。':'未来两天没有到期目标。'))
 const batch=items.filter(g=>g.highlight).slice(0,8).map(({id,title,due,important})=>({id,title,due,important}))
 if(batch.length>1&&data.configured){
   const ask=button('请千问建议先做哪项','bell',()=>singleAnalysis(ask,'pick',0,batch),'assist')
   list.append(ask)
 }
 const more=el('details'),count=items.filter(g=>!g.highlight).length
 more.append(el('summary','低优先级 · '+count+' 条'))
 for(const g of items){
   const row=el('div','','alert-row')
   const label=g.reason
   const link=button(g.title,null,()=>{selectedGoal=g.id;archived=false;go('goals')},'goal-title')
   const respond=value=>act('respond',{id:g.id,due:g.due,value})
   row.append(el('small',label),link,button('1 小时后',null,()=>respond('later')),button('今天不再提醒',null,()=>respond('seen')))
   if(data.advice?.pick===g.id)row.prepend(el('b','千问建议优先','due'))
   if(g.highlight)list.append(row)
   else more.append(row)
 }
 if(count)list.append(more)
}
function goalPage(box){
 const {items,notes}=data.workspace
 const open=items.filter(g=>!g.done)
 const isToday=page==='today'
 const current=!isToday&&items.find(g=>g.id===selectedGoal)
 const days=g=>(Date.parse(g.due)-Date.parse(data.date))/86400000
 const due=g=>{
   const n=days(g)
   const text=g.done?'已完成':n<0?'逾期 '+(-n)+' 天':n===0?'今天截止':n===1?'明天截止':'还有 '+n+' 天'
   return el('span',text,'due'+(!g.done&&n<=1?' soon':''))
 }
 function openDetail(g){
   selectedGoal=g.id;archived=!!g.done;go('goals')
 }
 function tab(done){
   const b=button((done?'已完成':'进行中')+'  '+(done?items.length-open.length:open.length),null,()=>{
     archived=done;render()
   },archived===done?'active':'')
   b.setAttribute('aria-pressed',String(archived===done))
   return b
 }
 function next(g){
   edit('step',{id:g.id,value:g.step})
 }
 box.classList.add('goals')
 if(current){
   const g=current
   const history=notes.filter(n=>n.goal===g.id)
   box.replaceChildren(button('‹  返回目标列表',null,()=>{selectedGoal=null;render()},'back'))
   const line=el('div','','row')
   line.append(due(g),el('small','截止日期　'+g.due))
   box.append(line,el('h1',g.title))
   const controls=el('div','','row')
   if(g.done)controls.append(button('重新开始','goals',()=>edit('reopen',{id:g.id,title:g.title}),'primary'))
   else controls.append(button('记录进度','plus',()=>edit('note',{id:g.id}),'primary'),
     button('编辑目标','new',()=>edit('revise',{id:g.id,value:g.title,due:g.due})),
     button('标记完成','check',()=>edit('done',{id:g.id,title:g.title})))
   if(!g.done)controls.append(button(g.important?'取消重要':'标为重要','bell',()=>act('flag',{id:g.id,value:!g.important})))
   box.append(controls)
   if(!g.done){
     const step=el('div','','step')
     step.append(el('b','下一步行动'),el('div',g.step||'写下一件现在就能做的小事。'))
     step.append(button(g.step?'修改':'设置下一步','new',()=>next(g)))
     box.append(step)
   }
   box.append(planView(g))
   box.append(el('h3','进度记录 · '+history.length))
   if(!history.length)box.append(el('p','还没有进度记录。'))
   for(const n of history){
     const entry=el('div','','entry')
     entry.append(el('small',n.stamp.slice(0,16)+' · 上海时间'),el('div',n.body))
     box.append(entry)
   }
   return
 }
 const heading=el('div','','row heading')
 heading.append(box.querySelector('h1'),button('新建目标','plus',()=>edit('add'),'primary'))
 box.append(heading)
 if(isToday){
   const count=notes.filter(n=>n.stamp.startsWith(data.date)).length
   box.append(el('p',data.date+'　·　今天记录 '+count+' 次进度'))
   const banners=el('div','','summary')
   for(const [label,total] of [['已逾期',open.filter(g=>days(g)<0).length],['今天截止',open.filter(g=>days(g)===0).length],['进行中',open.length]]){
     const stat=el('div')
     stat.append(el('small',label),el('b',total))
     banners.append(stat)
   }
   box.append(banners,reminderPanel(),el('h3','按截止日期推进'))
 }else{
   const tabs=el('div','','row tabs')
   tabs.append(tab(false),tab(true))
   box.append(tabs)
 }
 const list=isToday?open:items.filter(g=>!!g.done===archived)
 if(!list.length)box.append(el('p',!isToday&&archived?'还没有已完成的目标。':'还没有进行中的目标，先添加一件想完成的事吧。'))
 const latest=new Map()
 for(const n of notes)if(!latest.has(n.goal))latest.set(n.goal,n.body)
 for(const g of list){
   const row=el('article','','goal')
   const head=el('div','','row')
   const link=button(g.title,null,()=>openDetail(g),'goal-title')
   if(g.important&&!g.done)head.append(el('small','重要','due soon'))
   head.append(link,due(g))
   row.append(head,el('small','截止 '+g.due),el('p','最新进度　'+(latest.get(g.id)||'尚未记录')))
   if(!g.done&&g.step)row.append(el('div','下一步　'+g.step,'next'))
   if(!g.done)row.append(button('记录进度','plus',()=>edit('note',{id:g.id})),button(g.step?'修改下一步':'设置下一步','new',()=>next(g)))
   row.append(button('查看详情 ›',null,()=>openDetail(g)))
   box.append(row)
 }
}
// Only create trusted elements. Model output is always text, including raw HTML.
function formatReply(box,source){
 const fragment=document.createDocumentFragment()
 let list=null,code=null
 for(const raw of source.split('\n')){
   const line=raw.trim()
   if(/^```/.test(line)){
     if(code)code=null
     else {code=el('pre');fragment.append(code)}
     list=null;continue
   }
   if(code){code.append(raw+'\n');continue}
   if(!line){list=null;continue}
   if(/^(-{3,}|\*{3,})$/.test(line)){fragment.append(el('hr'));list=null;continue}
   const match=line.match(/^(#{1,6}|[-*+] |\d+[.)] |> )\s*/)
   const prefix=match?.[1]||''
   const type=/^\d/.test(prefix)?'ol':/^[-*+]/.test(prefix)?'ul':''
   const node=el(type?'li':prefix.startsWith('#')?'h3':prefix?'blockquote':'p')
   if(type){
     if(list?.localName!==type){
       list=el(type);fragment.append(list)
       if(type==='ol')list.start=parseInt(prefix,10)
     }
     list.append(node)
   }else{list=null;fragment.append(node)}
   const body=line.slice(match?.[0].length||0)
   for(const part of body.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g)){
     if(part.startsWith('**')&&part.endsWith('**')&&part.length>4)node.append(el('strong',part.slice(2,-2)))
     else if(part.length>2&&['*','`'].includes(part[0])&&part.at(-1)===part[0])node.append(el(part[0]==='*'?'em':'code',part.slice(1,-1)))
     else node.append(part)
   }
 }
 box.replaceChildren(fragment)
}
function chat(){
 const messages=data.history.filter(m=>m.thread===thread)
 const wrap=el('div','','wrap')
 if(!messages.length){
   section.className='empty'
   const logo=el('img');logo.src='/mark.svg';logo.alt=''
   const {nickname,assistant,style:voice}=data.identity
   const title=voice==='导师'?'今天想弄懂什么？':voice==='简洁'?'先做哪件事？':'今天想推进什么？'
   wrap.append(logo,el('div',assistant,'assistant-name'),el('h1',(nickname?nickname+'，':'')+title))
   logo.title=assistant
 }else{
   const log=el('div','','log')
   const auto=new Map(),seen=new Set()
   for(const v of data.memory.versions){
     if(seen.has(v.name))continue
     seen.add(v.name)
     if(v.undo&&v.source){
       if(!auto.has(v.source))auto.set(v.source,[])
       auto.get(v.source).push(v)
     }
   }
   for(const m of messages){
     const question=el('div',m.question,'question')
     question.id='message-'+m.id
     const info=turnInfo(m)
     const reply=el('div','','reply')
     const meta=m.meta?JSON.parse(m.meta):{}
     if(meta.team?.specs?.length&&!meta.research){
       reply.classList.add('plan-answer')
       reply.append(el('h3','计划草案 · '+meta.team.specs.length+' 步'))
       meta.team.specs.forEach((s,i)=>{
         const item=el('article')
         item.append(el('span',String(i+1).padStart(2,'0')),el('h4',s.title))
         if(s.requires.length)item.append(el('small','依赖步骤 '+s.requires.join('、')))
         item.append(el('b','验收材料'))
         const details=el('div')
         formatReply(details,s.criterion)
         item.append(details)
         reply.append(item)
       })
     }else formatReply(reply,m.answer)
     log.append(question,el('b',data.identity.assistant,'speaker'),reply,info)
     if(m.meta){
       const {team,research}=JSON.parse(m.meta)
       if(research?.events.length){
         const box=el('details','','chat-team mcp-report')
         const report=el('div','','team-report')
         box.append(el('summary','MCP 调用与证据 · '+research.sources.length+' 个来源'),report)
         for(const e of research.events)if(e.state!=='执行中')report.append(el('div',e.tool+' · '+e.state+' · '+e.ms+' ms'))
         for(const f of research.sources){
           const row=el('div',f.source)
           row.append(el('p','SHA-256 '+f.sha256))
           report.append(row)
         }
         log.append(box)
       }
       if(team)log.append(chatReport(team))
     }
     if(m.trace_id)log.append(tracePanel(m.trace_id))
     if(!m.meta)for(const r of data.runs)if(m.answer.includes('['+r.hash.slice(0,16)+']'))log.append(runButton(r))
     for(const v of auto.get(m.id)||[]){
       const line=el('div','','auto-memory')
       line.append(el('span','✓ 已记住你的'+v.name+' · '+v.value),button('撤销',null,async()=>{
         const draft=$('.composer textarea')?.value
         await act('undoMemory',{value:v.undo},()=>error(Error('已撤销「'+v.name+'」，聊天原文仍保留'),true))
         const input=$('.composer textarea')
         if(draft&&input&&!input.value){input.value=draft;input.dispatchEvent(new Event('input'))}
       }))
       log.append(line)
     }
     if(data.configured&&data.memory.mode!=='手动'){
       const analyze=button('用千问提取记忆','memory',()=>singleAnalysis(analyze,'extract',m.id,m.question),'assist')
       const more=button('记忆选项',null,()=>{
         analyze.hidden=!analyze.hidden
         more.setAttribute('aria-expanded',String(!analyze.hidden))
       },'memory-options',true)
       more.textContent='···'
       more.setAttribute('aria-expanded','false')
       analyze.hidden=true
       info.append(more,analyze)
     }
     suggestions(log,data.memory.candidates.filter(c=>c.source===m.id),true)
   }
   section.append(log);requestAnimationFrame(()=>{
     const speaker=log.querySelector('.speaker:last-of-type')||[...log.querySelectorAll('.speaker')].at(-1)
     log.scrollTop=log.scrollHeight
     if(speaker&&log.isConnected&&speaker.getBoundingClientRect().top<log.getBoundingClientRect().top)
       log.scrollTop+=speaker.getBoundingClientRect().top-log.getBoundingClientRect().top-16
   })
 }
 const composer=el('div','','composer'),input=el('textarea'),tools=el('div','','tools')
 input.rows=2;input.maxLength=3000;input.placeholder=model?'给 '+data.identity.assistant+' 发消息…':'问问 '+data.identity.assistant+'，今天有什么安排？'
 input.setAttribute('aria-label','消息')
 const send=button('发送','send',()=>ask(input.value),'send',true)
 send.disabled=true
 input.oninput=()=>send.disabled=!input.value.trim()
 input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();send.click()}}
 tools.append(button('新建目标','plus',()=>edit('add'),'',true))
 settings(tools,send)
 composer.append(input,tools)
 const quick=el('div','','quick')
 quick.append(button('实验示例','brief',()=>ask('比较两次实验的 Macro-F1，根据实验结果制定下一步验证计划')),button('今日简报','brief',()=>ask('生成今日简报')),button('新建目标','goals',()=>edit('add')),button('记住偏好','memory',()=>edit('remember')))
 wrap.append(composer,quick);section.append(wrap)
 if(innerWidth>720)input.focus()
}
const setup=$('#setup'),identity=$('#identity')
let initial=false
function openIdentity(first){
 if(busy&& !first)return
 initial=first
 document.body.classList.remove('show')
 const p=data.identity
 $('#welcome-title').textContent=first?'欢迎来到 Obrit':'助手设置'
 $('#intro').textContent=first?'先认识一下吧。名字和说话风格，以后都能改。':'调整称呼和默认风格，预览一下新的问候。'
 $('#save').textContent=first?'开始使用':'保存设置'
 $('#skip').textContent=first?'使用默认设置':'取消'
 $('#issue').textContent=''
 setup.elements.assistant.value=p.assistant
 setup.elements.nickname.value=p.nickname
 setup.elements.cloudNames.checked=p.cloudNames
 const descriptions={伙伴:'温暖自然',简洁:'直说重点',导师:'循序渐进'}
 $('#voices').replaceChildren()
 for(const voice of data.styles){
   const label=el('label'),radio=el('input')
   radio.type='radio';radio.name='style';radio.value=voice;radio.checked=voice===p.style
   label.append(radio,el('b',voice),el('small',descriptions[voice]))
   $('#voices').append(label)
 }
 preview()
 identity.showModal()
 identity.scrollTop=0
}
function preview(){
 const {assistant,nickname,style}=setup.elements
 const user=nickname.value.trim(),name=assistant.value.trim()||'Obrit'
 const sample={伙伴:'今天想一起推进哪件事？',简洁:'今天的优先事项是什么？',导师:'想先弄懂哪个问题？我们可以从一个例子开始。'}
 $('#example').textContent=(user?user+'，':'')+'你好！我是 '+name+'。'+sample[style.value]
}
async function saveIdentity(skip){
 if(busy)return
 busy=true
 const draft=$('textarea')?.value
 const {assistant,nickname,style:voice,cloudNames}=setup.elements
 try{
   data=await api(skip?'skip':'identity',{value:{assistant:assistant.value,nickname:nickname.value,style:voice.value,cloudNames:cloudNames.checked}})
   style=data.identity.style
   share=false;semanticThread=null;historyThread=null
   identity.close()
   render()
   if(draft && $('textarea')){$('textarea').value=draft;$('textarea').dispatchEvent(new Event('input'))}
 }catch(e){$('#issue').textContent=e.message}
 finally{busy=false}
}
setup.oninput=preview
setup.onsubmit=e=>{e.preventDefault();saveIdentity(false)}
$('#skip').onclick=()=>initial?saveIdentity(true):identity.close()
identity.oncancel=e=>{if(busy)e.preventDefault()}
async function start(){
 try{
   data=await api('state')
   if(!data.identity||!data.memory||!data.inbox||!data.workspace||!data.supportsAssist||!data.work)throw Error('请关闭旧版服务，重新启动 Obrit。')
   style=data.identity.style
   render()
   if(!data.identity.ready)openIdentity(true)
 }catch(e){error(e)}
}
start()
async function checkConnection(){
 if(stopped||busy)return
 if(!data)return start()
 const version=data
 try{
   const {inbox}=await api('ping')
   if(!inbox||version!==data||busy||stopped)return
   if(JSON.stringify(inbox)!==JSON.stringify(data.inbox)){
     data.inbox=inbox;paintBadge()
     if(page==='today'&&!dialog.open&&!$('.reminders details')?.open){
       const next=await api('state')
       if(version===data&&!busy&&page==='today'&&!dialog.open&&!$('.reminders details')?.open){
         const position=section.scrollTop;data=next;render();section.scrollTop=position
       }
     }
   }
 }catch{}
}
setInterval(checkConnection,15000)
window.addEventListener('focus',checkConnection)
document.addEventListener('keydown',e=>{if(e.key==='Escape')document.body.classList.remove('show')})

document.addEventListener('click',e=>{
 if(document.body.classList.contains('show') && !e.target.closest('aside') && !e.target.closest('header')){
   e.preventDefault()
   e.stopPropagation()
   document.body.classList.remove('show')
 }
},true)

const traceStates={running:'执行中',ok:'已完成',failed:'失败',cancelled:'已取消',interrupted:'重启中断',fallback:'已降级'}
const traceErrors={disconnect:'连接断开',timeout:'等待超时',denied:'权限不足',unknown:'编号未匹配',invalid_tool:'工具未注册',rejected:'审核未通过',
  memory_changed:'资料或授权有变',budget:'费用超限',token_budget:'Token 超限',invalid_json:'JSON 无效',invalid_args:'参数无效',
  invalid_result:'结果校验失败',incompatible:'条件不可比',circuit:'熔断中',http429:'服务限流',http5xx:'上游异常',interrupted:'服务中断',
  tool_error:'工具返回错误',duplicate:'重复请求',failed:'操作失败',cancelled:'用户取消',incomplete:'未完整返回',limit:'达到轮次上限'}
function traceLine(t){
 const root=t.nodes[0]
 const retries=t.nodes.reduce((v,n)=>v+n.retry,0)
 const degraded=t.nodes.some(n=>n.state==='fallback')
 const tag=root.error==='duplicate'&&root.state==='fallback'?'已复用':root.state==='ok'&&retries?'重试后完成':root.state==='ok'&&degraded?'降级完成':traceStates[root.state]
 return root.action+' · '+tag+' · '+Math.round(root.ms)+' ms'
}
function tracePanel(id,known){
 const box=el('details','','trace-panel')
 const title=known?new Date(known.nodes[0].start).toLocaleString('zh-CN')+'　'+traceLine(known):'执行详情'
 const body=el('div','','trace-body')
 box.append(el('summary',title),body)
 box.ontoggle=async()=>{
   if(!box.open)return
   body.replaceChildren(el('p','读取本机记录…'))
   try{
     const t=known&&known.nodes[0].end?known:(await api('traces')).traces.find(r=>r.id===id)
     if(!t){body.textContent='此记录已超出最近 100 次的保留范围。';return}
     const nodes=t.nodes,root=nodes[0]
     const sum=k=>nodes.reduce((v,n)=>v+n[k],0)
     const longest=nodes.filter(n=>!nodes.some(m=>m.parent===n.id)).sort((a,b)=>b.ms-a.ms)[0]
     const lanes=nodes.filter(n=>n.agent==='Planner'&&['时间优先','风险优先'].includes(n.action))
     const overlap=lanes.length===2?Math.max(0,Math.min(...lanes.map(n=>n.end||Date.now()))-Math.max(...lanes.map(n=>n.start))):0
     const time=Math.max(1,root.ms||Date.now()-root.start)
     body.replaceChildren(el('strong',traceLine(t)),el('small','Trace ID '+id+(t.checks?' · 授权快照复核 '+t.checks+' 次':'')),
       el('p','输入 '+sum('sent')+' / 输出 '+sum('received')+' tokens · 估算 '+money(sum('units'))+(sum('pending')?' · 另预留 '+money(sum('pending')):'')),
       el('p',(lanes.length===2?'规划重叠 '+overlap.toFixed(1)+' ms · ':'')+'最耗时末端节点　'+(longest.tool||longest.action)+' '+longest.ms.toFixed(1)+' ms'))
     const lookup=new Map(nodes.map((n,i)=>[n.id,i+1]))
     for(const [i,n] of nodes.entries()){
       const row=el('div','','trace-node '+n.state)
       const link=n.parent?' ← #'+lookup.get(n.parent):''
       const label='#'+(i+1)+link+'　'+n.agent+' · '+n.action+(n.tool?' · '+n.tool:'')
       row.append(el('span',label),el('b',traceStates[n.state]+' · '+n.ms.toFixed(1)+' ms'))
       const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
       svg.setAttribute('viewBox','0 0 1000 6');svg.setAttribute('preserveAspectRatio','none')
       const bar=document.createElementNS(svg.namespaceURI,'rect')
       const x=Math.min(996,Math.max(0,(n.start-root.start)/time*1000))
       bar.setAttribute('x',String(x));bar.setAttribute('width',String(Math.min(1000-x,Math.max(4,n.ms/time*1000))))
       bar.setAttribute('height','6');svg.append(bar);row.append(svg)
       row.append(el('small',['+'+(n.start-root.start).toFixed(1)+' ms',n.model,n.summary,n.retry?'重试 '+n.retry+' 次':'',
         n.error?(traceErrors[n.error]||n.error):'',n.model?'输入 '+n.sent+' / 输出 '+n.received+' · '+money(n.units):'',n.pending?'未结算 '+money(n.pending):''].filter(Boolean).join(' · ')))
       row.title='Span ID '+n.id+'　'+new Date(n.start).toLocaleTimeString('zh-CN')+' → '+(n.end?new Date(n.end).toLocaleTimeString('zh-CN'):'进行中')
       body.append(row)
     }
   }catch(e){body.textContent=e.message}
 }
 return box
}
async function tracePage(box){
 box.append(el('p','仅保留最近 100 次本机记录。展开查看调用关系与耗时，横条共用同一时间轴。'),button('刷新记录','calendar',()=>go('traces')))
 try{
   const {traces}=await api('traces')
   if(!traces.length)box.append(el('p','还没有执行记录。发送一条消息后回来查看。'))
   for(const t of traces)box.append(tracePanel(t.id,t))
 }catch(e){error(e)}
}
