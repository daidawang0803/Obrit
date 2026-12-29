import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import {handoff,review} from './coding.js';
import {researchChat,researchIntent} from './experiment-agent.js';
import {randomUUID} from 'node:crypto';
import {chatTeam,needsTeam} from './chat-team.js';
import {teamPreview,teamPlan} from './team.js';
import {decode} from './plans.js';
import {assist} from './assist.js';
import {excluded} from './router.js';
import {extract,cityEdit,cityStatement} from './memory.js';
import { Journal,day,today } from './store.js';
import { greeting,defaults } from './profile.js';
import { brief } from './brief.js';

import {configured,converse,decideCity,limit,models,styles} from './cloud.js';

import {failure,span,syncSpan} from './trace.js';
const recoveryTest=process.argv.includes('--demo')&&process.argv.includes('--recovery-test')&&!!process.send;
const demo=process.argv.includes('--demo');
const demoPort=process.argv.includes('--browser-test')?43824:process.argv.includes('--stage2')?43823:43822;
const port=recoveryTest?43825:demo?demoPort:43821;
const host='127.0.0.1:'+port;
const origin='http://'+host;
if(!demo) mkdirSync('.obrit',{recursive:true});
const db=new Journal(recoveryTest?'test-journal.db':demo?':memory:':'.obrit/journal.db');
const files=new Map([['/','index.html'],['/app.js','app.js'],['/work.js','work.js'],['/style.css','style.css'],['/mark.svg','mark.svg']]);
const state=()=>({vectorCount:db.manager.cacheCount(),documents:db.library.list(),skills:db.skills.list(),runs:db.research.all(),work:db.plans.view(),supportsAssist:true,inbox:db.reminders.inbox(),memory:db.memories.local(today()),workspace:db.workspace(),identity:db.identity(),...db.snapshot(),history:db.history(),demo,configured:configured()&&!demo,
  models,styles,limit,desktop,totals:db.totals()});
let generating=false;
const desktop=process.argv.includes('--desktop');
const server=createServer(async (req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  res.setHeader('X-Content-Type-Options','nosniff');
  const fail=(n:number,msg:string)=>{failure(Error(n===403?'denied':'failed'));res.writeHead(n);res.end(JSON.stringify({error:msg}));};
  if(req.headers.host!==host) return fail(403,'无效地址');
  try {
    const file=files.get(req.url??'');
    if(req.method==='GET' && file){
      res.setHeader('Content-Type',({'html':'text/html','css':'text/css','js':'text/javascript','svg':'image/svg+xml'}[file.split('.')[1]])+'; charset=utf-8');

      return res.end(readFileSync('web/'+file));
    }
    if(req.method!=='POST'||req.url!=='/api'||req.headers.origin!==origin||
      req.headers['content-type']!=='application/json') return fail(403,'请求被拒绝');

    let body='';
    req.setEncoding('utf8');
    for await(const part of req){body+=part;if(body.length>1600000)return fail(413,'内容太长');}
    const {op,requestId,autoTeam,includeHistory,semantic,id,name,value,due,thread,model,style,share,kind,expires,proposal,expected}=JSON.parse(body);
    const field=(s:unknown)=>{
      if(typeof s!=='string'||!s.trim()||s.length>3000) throw Error('请检查输入，最多 3000 字');
      return s.trim();
    };
    if(op==='traces')return res.end(JSON.stringify({traces:db.traces.recent()}));
    return await db.traces.run(typeof op==='string'?op:'',async()=>{
    if(generating && !['state','ping'].includes(op))return fail(409,'正在回复，请稍候');
    // Explicit consent gaps must stop before local lookup, history, team or cloud dispatch.
    if(op==='ask'||op==='cloud'){
      const q=field(value).normalize('NFKC').replace(/\s/g,'');
      const denied=/(?:没(?:有)?|未)(?:同意|授权|允许)(?:你)?(?:共享|读取|使用|访问|调取)|(?:别|请勿|不要|禁止|无需)(?:再)?(?:调取?|代入|带入|套用|引用).{0,12}(?:档案|资料|偏好|个人|记忆|我的)/.test(q);
      const thirdParty=/(?:同门|同伴|队友|同事|同学)(?:问|想知道|的)|[他她]自己(?:的|惯用|常用)/.test(q);
      if(denied||thirdParty)
        return fail(403,'本轮已停止，未使用个人档案或调用模型。若要问通用问题，请去掉涉及个人档案或他人身份的表述。');
    }
    if((op==='cloud'||op==='ask')&&syncSpan('Supervisor','选择路由',()=>researchIntent(field(value)))){
      const cancel=new AbortController();
      res.on('close',()=>cancel.abort());
      const signal=AbortSignal.any([cancel.signal,AbortSignal.timeout(32000)]);
      const streaming=op==='cloud';
      const emit=(event:object)=>{if(streaming&&!res.destroyed)res.write(JSON.stringify(event)+'\n');};
      generating=true;
      try{
        res.setHeader('Content-Type',streaming?'application/x-ndjson; charset=utf-8':'application/json');
        const reply=await researchChat(db,{thread:field(thread),question:field(value),requestId:requestId===undefined?randomUUID():field(requestId),
          autoTeam:autoTeam!==false,share:!streaming||share===true,disconnectDemo:demo&&process.argv.includes('--browser-test')&&value==='演示断线恢复并根据实验结果制定验证计划'},signal,active=>emit({active}));
        if(streaming){emit({delta:reply});emit({done:true});return res.end();}
        return res.end(JSON.stringify(state()));
      }catch(e){
        failure(e);
        if(!res.headersSent)throw e;
        emit({error:'本机协作中断，请重试'});return res.end();
      }finally{generating=false;}
    }
    switch(op){
      case 'document':db.library.add(field(name),decode(value));break;
      case 'removeDocument':db.library.remove(field(value));break;
      case 'skill':db.skills.propose(Number(id),field(name),field(value));break;
      case 'approveSkill':db.skills.approve(Number(id));break;
      case 'useSkill':db.skills.use(Number(id),Number(value),today());break;
      case 'handoff':
        res.setHeader('Content-Type','application/json');
        return res.end(JSON.stringify(handoff(db.plans,Number(id),Number(value))));
      case 'review':
        await review(db.plans,Number(id),Number(value.index),value.token,value.diff,value.tap);
        break;
      case 'researchImport':db.research.ingest(decode(value));break;
      case 'researchLink':db.research.link(Number(id),field(value));break;
      case 'researchRead':
        res.setHeader('Content-Type','application/json');
        return res.end(JSON.stringify({body:db.research.read(field(value)).body.toString('utf8')}));
      case 'teamPreview': {
        res.setHeader('Content-Type','application/json');
        return res.end(JSON.stringify(teamPreview(db,Number(id))));
      }
      case 'team': {
        if(!value?.goal||value.goal.id!==Number(id)||typeof share!=='boolean'||!Array.isArray(value.facts))
          return fail(400,'请重新选择目标和资料');
        if(share&&(demo||!configured()))return fail(403,'此环境未开启千问协作');
        const cancel=new AbortController();
        const timeout=setTimeout(()=>cancel.abort(new DOMException('timeout','TimeoutError')),120000);
        res.on('close',()=>cancel.abort());
        generating=true;
        try{
          const team=await teamPlan(db,value.goal,value.facts,share,cancel.signal);
          res.setHeader('Content-Type','application/json');
          res.end(JSON.stringify({team,totals:db.totals()}));
        }catch(e){
          failure(cancel.signal.aborted?cancel.signal.reason:e);
          const reason=e instanceof Error?e.message:'';
          fail(400,((reason==='budget'||reason==='token_budget')?'预算不足。':cancel.signal.aborted?'协作已超时。':
            reason.startsWith('请')?reason:'协作中断或模型输出无效。')+'计划未更改。');
        }finally{clearTimeout(timeout);generating=false;}
        return;
      }
      case 'plan':
        syncSpan('Plan',value?.action==='approve'?'审批':value?.action==='draft'?'草案':'更新状态',()=>db.plans.apply(Number(id),value,today()));
        break;
      case 'file':{
        const file=db.plans.file(Number(id),field(value));
        res.setHeader('Content-Type','application/octet-stream');
        res.setHeader('Content-Disposition','attachment; filename="evidence.bin"');
        return res.end(file.body);
      }
      case 'flag':db.reminders.flag(Number(id),value);break;
      case 'assist': {
        if(demo||!configured()||share!==true)return fail(403,'需要单次授权并配置百炼');
        const cancel=new AbortController();
        const timer=setTimeout(()=>cancel.abort(new DOMException('timeout','TimeoutError')),30000);
        res.on('close',()=>cancel.abort());
        generating=true;
        try{
          const advice=await span('Model','协作分析',()=>assist(db,field(name),Number(id),value,cancel.signal));
          res.setHeader('Content-Type','application/json');
          res.end(JSON.stringify({...state(),advice}));
        }catch(e){
          failure(cancel.signal.aborted?cancel.signal.reason:e);
          const code =e instanceof Error?e.message:'';
          const reason=code==='blocked'?'内容含敏感标记、过长或已变更，未发送。':
            (code==='budget'||code==='token_budget')?'预算不足。':'分析未完成或结果无效。';
          fail(400,reason+'已保留本地结果。');
        }finally{clearTimeout(timer);generating=false;}
        return;
      }
      case 'cloud': {
        const local=(cityEdit(field(value))||db.memories.coveredCity(field(value),today()))?'收到。':db.answerFor(field(thread),field(value));
        if(local!==null){
          const reply=db.record(field(thread),field(value),local);
          res.setHeader('Content-Type','application/x-ndjson; charset=utf-8');
          return res.end(JSON.stringify({delta:reply})+'\n'+JSON.stringify({done:true})+'\n');
        }
        if(demo||!configured())return fail(400,'未配置密钥，请先导入百炼密钥。');
        if(!models.includes(model)||!styles.includes(style)||typeof share!=='boolean')return fail(400,'请检查模型设置');
        const request={model,style,share,includeHistory:includeHistory===true,semantic:semantic===true&&share,question:field(value),thread:field(thread)};
        const cancel=new AbortController();
        const cooperate=autoTeam===true&&needsTeam(request.question);
        const timeout=setTimeout(()=>cancel.abort(new DOMException('timeout','TimeoutError')),cooperate?150000:90000);
        res.on('close',()=>cancel.abort());
        res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8'});
        const emit=(event:object)=>{if(!res.destroyed)res.write(JSON.stringify(event)+'\n');};
        generating=true;
        try{
          emit({start:true});
          const reply=cooperate?await chatTeam(db,{...request,cloud:true},cancel.signal,active=>emit({active})):
            await span('Chat','选择路由',()=>decideCity(db,request,cancel.signal));
          if(reply!==undefined)emit({delta:reply});
          else await span('Chat','协作分析',()=>converse(db,request,cancel.signal,emit));
          emit({done:true});
        }catch(e){
          failure(cancel.signal.aborted?cancel.signal.reason:e);
          const code =e instanceof Error?e.message:'';
          emit({error:(code==='budget'||code==='token_budget')?'剩余预算不足，已暂停云端调用。':
            code==='limit'?'达到工具轮次上限，请缩小任务范围。':
            cancel.signal.aborted?'已超时，请重试。':'云端调用未完成，请检查网络、密钥或模型权限。可切换到离线模式。'});
        }finally{clearTimeout(timeout);generating=false;res.end();}
        return;
      }
      case 'ping': return res.end(JSON.stringify({inbox:db.reminders.inbox()}));
      case 'policy':db.reminders.configure(value);break;
      case 'respond':db.reminders.respond(Number(id),field(due),field(value));break;
      case 'state': break;
      case 'identity': db.saveIdentity(value);break;
      case 'skip': if(!db.identity().ready)db.saveIdentity(defaults);break;
      case 'add': {
        const created=db.addFromForm(field(value),field(due));
        res.setHeader('Content-Type','application/json');
        return res.end(JSON.stringify({...state(),created}));
      }
      case 'shutdown':
        if(!desktop)return fail(403,'请从启动终端关闭服务');
        res.end('{}');
        server.close(()=>db.close());
        return;
      case 'revise': db.revise(Number(id),field(value),field(due));break;
      case 'step': db.setStep(Number(id),value);break;
      case 'reopen': db.reopen(Number(id));break;
      case 'note': db.update(Number(id),field(value));break;
      case 'done': db.update(Number(id));break;
      case 'ackMemory':db.memories.acknowledge(value);break;
      case 'clearVectors':db.manager.clearVectors();break;
      case 'memoryMode':db.memories.setMode(field(value));break;
      case 'undoMemory':db.memories.undo(field(value));break;
      case 'acceptNew':db.memories.acceptNew(value);break;
      case 'dismiss': db.memories.dismiss(Number(id));break;
      case 'remember': {
        const until=expires?day(field(expires)):null;
        if(until&&until<today())return fail(400,'请选择今天或之后的有效日期');
        db.memories.save({name:field(name),value:field(value),kind:kind??'偏好'},until,proposal,expected);
        break;
      }
      case 'forget': db.forget(field(name));break;
      case 'delete': db.removeThread(field(thread));break;
      case 'ask': {
        const q=field(value);
        if(autoTeam!==false&&needsTeam(q)){
          const cancel=new AbortController();
          res.on('close',()=>cancel.abort());
          generating=true;
          try{await chatTeam(db,{thread:field(thread),question:q,cloud:false,share:true},AbortSignal.any([cancel.signal,AbortSignal.timeout(32000)]));}
          finally{generating=false;}
          break;
        }
        const summary=async()=>{
          const stop=new AbortController();
          res.on('close',()=>stop.abort());
          generating=true;
          try{return await span('Chat','生成简报',()=>brief(db,AbortSignal.any([stop.signal,AbortSignal.timeout(15000)])),'离线模拟');}
          finally{generating=false;}
        };
        const data=db.snapshot();
        const matches=db.manager.facts(field(thread),q,today());
        const reply=excluded(q)?'本轮没有使用个人记忆。需要通用问答时可选择千问模型。':db.answerFor(field(thread),q)??(/^查资料\s+/.test(q)?db.library.search(q.slice(3)):
          (cityEdit(q)||cityStatement(q))?'收到。':
          extract(q).length?(db.memories.mode()==='手动'&&!/^(?:请)?(?:帮我)?记住/.test(q)?
            '手动模式下，这条消息没有写入长期记忆。需要保存时请以「记住」开头。':'收到。'):
          /^(?:生成|查看)?(?:今天|今日简报|简报|今日安排)$/.test(q)?(await summary()).text:
          /^(?:查看|我的|查看我的)?(?:记忆|偏好)$/.test(q)?data.prefs.map(p=>p.name+' · '+p.value).join('\n')||'还没有已确认的有效记忆。':
          matches.length?matches.map(m=>m.name+' · '+m.value).join('\n'):
          /^(你好|嗨|hello|hi|你是谁|你叫什么名字|你叫什么)[！!？?。]*$/i.test(q)?greeting(db.identity()):
          /简报|今天|今日|安排|进度/.test(q)?(await summary()).text:
          /目标|任务/.test(q)?data.goals.map(g=>g.title+' · '+g.due).join('\n')||'还没有进行中的目标。点击下方的「新建目标」开始吧。':
          /我的.*(研究方向|求职城市|毕业届别|求职方向|编程语言|记忆|偏好)/.test(q)?'没有找到相关的有效记忆。你可以在「记忆」中查看待确认的信息。':
          '我目前处于离线模式，可以查看今日简报、目标和偏好。试试输入「今天有什么安排？」。如需自由问答，请在输入框下方选择千问模型。');
        syncSpan('Chat','保存对话',()=>db.record(field(thread),q,reply));break;
      }
      default: return fail(400,'不支持的操作');
    }
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(state()));
    });
  } catch(e){ fail(400,e instanceof Error && /^(日期|请|没有这个)/.test(e.message)?e.message:'操作失败，请检查输入后重试'); }
});
server.on('error',e=>{console.error('Obrit 启动失败，请检查本地端口 '+port,(e as NodeJS.ErrnoException).code);db.close();process.exitCode=1;});
server.listen(port,'127.0.0.1',()=>{db.traces.recover();console.log('Obrit '+origin);});
