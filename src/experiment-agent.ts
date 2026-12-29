import {span,failure,fallback,recheck} from './trace.js';
import {fileURLToPath} from 'node:url';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {Executor,localTransport,ids,type Tool,type Event} from './mcp.js';
import {coordinate,proofTitle,type Progress} from './team.js';
import {Journal,today} from './store.js';

type Mode='incompatible'|'deny'|'unknown'|'list'|'detail'|'compare'|'plan'|'evidence';
type Intent={mode:Mode;runs:string[]};
// Supervisor's local branch. No free text is sent as a tool argument.
export function researchIntent(q:string):Intent|undefined{
  const specific=/runreview|cnn-lstm-|实验|预测文件|predictions\.jsonl|run\.json/i.test(q);
  const path=/[a-z]:[\\/]|\\|\/|\.\.|file:|powershell|cmd\.exe|shell|系统命令/i.test(q);
  if(path&&(specific||/读取|打开|访问/.test(q)))return {mode:'deny',runs:[]};
  if(!specific||/^(查资料|回顾\s|解释|什么是|介绍)|不要|不用|无需|别查|禁止/.test(q))return;
  if(/删除|改写|修改|覆盖|外发|上传|导出|发给|发送|运行命令|执行命令|私有|真实科研/.test(q))return {mode:'deny',runs:[]};
  if(/(协议|划分|指标版本|数据集).{0,4}(不一致|不同|不一样)/.test(q))return {mode:'incompatible',runs:[]};
  if(!/runreview|cnn-lstm-|实验(?:的)?(?:结果|列表|复盘|证据)|最近.{0,4}实验|(?:查|比较|对比|分析|复盘|看看|核对|不存在).{0,12}实验|实验.{0,15}(?:macro|准确率|预测|比较|对比|两次)|实验\s*[a-z0-9]/i.test(q))return;
  const tokens=q.toLowerCase().match(/[a-z0-9_][a-z0-9_.-]*/g)?.map(t=>t.replace(/\.$/,''))??[];
  const runs=tokens.filter(t=>! /^(runreview|macro[-_]?f1|macro|f1|accuracy|vs|and|id|2|p2p|mail|mcp)$/.test(t));
  if(/不存在|未知实验|无效编号|我的实验|未授权|私密|第三次/.test(q)||runs.some(t=>!ids.some(i=>i===t))||runs.length>2||new Set(runs).size!==runs.length)
    return {mode:'unknown',runs:[]};
  const plan=/验证计划|制定|规划|下一步|复测计划|验证方案/.test(q);
  if(runs.length===1&&(plan||/比较|对比|两次|变化/.test(q)))return {mode:'unknown',runs};
  const mode=plan?'plan':runs.length===1?(/证据|预测/.test(q)?'evidence':'detail'):
    runs.length===2||/比较|对比|复盘|变化|分析|证据|macro/i.test(q)?'compare':'list';
  return {mode,runs:runs.length?runs:[...ids]};
}
const grants:Record<Mode,Tool[]>={
  incompatible:[],deny:[],unknown:[],list:['list_runs'],detail:['get_run'],evidence:['get_evidence'],
  compare:['compare_runs','get_review'],plan:['compare_runs','get_review','get_evidence']
};
const percent=(x:number)=>(100*x).toFixed(2)+'%';
const show=(r:{id:string;n:number;macro_f1:number;accuracy:number})=>
  r.id+' · '+r.n+' 条 · Macro-F1 '+percent(r.macro_f1)+' · 准确率 '+percent(r.accuracy);
const root='examples/public-traffic-class-weight/experiments/';
const errors:Record<string,string>={
  memory_changed:'相关记忆发生变化，请重新提问',timeout:'工具超时，已达到重试上限',disconnect:'MCP 服务断开，重连失败',invalid_result:'返回结果与请求或证据不符',
  tool_error:'公开文件无法读取或校验失败，请检查 RunReview 样例版本',unavailable:'服务没有提供所需工具',
  dependency:'前置步骤尚未完成',invalid_args:'参数校验未通过',denied:'工具未授权',review:'未获审核通过'
};
type Request={thread:string;question:string;requestId:string;autoTeam:boolean;share:boolean;disconnectDemo?:boolean};
type Team=Awaited<ReturnType<typeof coordinate>>;
type Proof={source:string;sha256:string};
export async function researchChat(db:Journal,req:Request,signal:AbortSignal,progress?:Progress){
  const {question,thread,requestId}=req;
  const intent=researchIntent(question);
  if(!intent)return;
  if(!/^[a-zA-Z0-9-]{1,64}$/.test(requestId))throw Error('请检查请求编号');
  const prior=db.priorResearch(thread,requestId);
  if(prior){
    if(prior.question!==question)throw Error('请使用新的请求编号');
    fallback(Error('duplicate'),'复用已验证结果');
    return String(prior.answer);
  }
  const mode=intent.mode==='plan'&&!req.autoTeam?'compare':intent.mode;
  const notify=(e:Event)=>progress?.(['本机 MCP · '+e.tool+' · '+e.state]);
  let simulate=req.disconnectDemo===true;
  const executor=new Executor(grants[mode],signal,notify,()=>{
    if(!simulate)return localTransport();
    simulate=false;
    // Explicit demo only. The fixed fixture exits on the first read, before returning data.
    return new StdioClientTransport({command:process.env.OBRIT_MCP_PYTHON||(process.platform==='win32'?'python':'python3'),
      args:['-I','-B',fileURLToPath(new URL('../examples/mcp_fault.py',import.meta.url)),'disconnect'],stderr:'ignore'});
  });
  const sources:Proof[]=[];
  let team:Team|undefined;
  const source=(r:{id:string;manifest:string;predictions:string})=>{
    sources.push({source:root+r.id+'/run.json',sha256:r.manifest},{source:root+r.id+'/predictions.jsonl',sha256:r.predictions});
  };
  async function investigate({runs:[baseline,candidate]}:Intent){
    if(mode==='deny'||mode==='unknown'||mode==='incompatible')failure(Error(mode==='deny'?'denied':mode));
    if(mode==='incompatible')return '按你描述的条件，这两次实验不可直接比较。请统一数据集、划分和评价协议后复测。未用公开样例替代。';
    if(mode==='deny')return '仅支持读取 RunReview 固定公开样例。没有访问指定路径或执行外部操作，扩大权限需要单独授权。';
    if(mode==='unknown')return '未找到指定实验或缺少可比较的两个编号。可用公开编号为 '+ids.join('、')+'。未代入其他实验。';
    if(mode==='list'){
      const result=await executor.execute({key:'list',tool:'list_runs',args:{},requires:[]});
      result.runs.forEach(source);
      return ['公开样例只有两次实验，没有时间戳。按报告中的基线、候选顺序展示，无法确认时间先后。',...result.runs.map(show)].join('\n');
    }
    if(mode==='detail'){
      const r=await executor.execute({key:'detail',tool:'get_run',args:{run:baseline},requires:[]});
      source(r.info);
      return [show(r.info),'数据集 '+r.snapshot+' · 协议 '+r.protocol+' · 划分 '+r.split.slice(0,12)].join('\n');
    }
    if(mode==='evidence'){
      const r=await executor.execute({key:'proof',tool:'get_evidence',args:{run:baseline},requires:[]});
      source(r.info);
      return show(r.info)+'\n正确 '+r.correct+'/'+r.info.n+' · '+r.source;
    }
    const args={baseline,candidate};
    const pair=await executor.execute({key:'compare',tool:'compare_runs',args,requires:[]});
    if(!pair.comparable)failure(Error('incompatible'));
    if(!pair.comparable)return '不可直接比较，以下条件缺失或不一致 '+pair.issues.join('、')+'。请先统一数据与评价口径。';
    const review=await executor.execute({key:'review',tool:'get_review',args,requires:['compare']});
    if(!review.comparable)failure(Error('incompatible'));
    if(!review.comparable)return '复盘条件不一致，停止分析 '+review.issues.join('、');
    const delta=(pair.macro_delta>0?'+':'')+(pair.macro_delta*100).toFixed(2)+' 个百分点';
    const changes=[review.lowest,review.highest];
    const rows=[pair.baseline,pair.candidate];
    rows.forEach(source);
    const facts=['事实 · 同一测试划分与评价协议，按基线 → 候选比较',...rows.map(show),
      'Macro-F1 变化 '+delta+'。逐类召回变化最大的是 '+changes.map(c=>c.label+'（命中 '+c.before+' → '+c.after+'，共 '+c.n+' 条）').join('、')+'。',
      '推测 · 类别权重可能改变不同类别间的取舍。仅凭这两次结果无法确认因果。'];
    if(mode!=='plan')return [...facts,intent!.mode==='plan'?'当前为单 Agent，未启动协作规划。':'建议 · 固定划分和随机种子，单独复测权重影响。'].join('\n');
    const select=()=>req.share&&/我的研究方向/.test(question)?db.builder.build(thread,question,today(),true).facts
      .filter(f=>f.name==='研究方向'&&f.value.length<=80).map(({name,value})=>({name,value})):[];
    const allowed=select();
    const check=()=>{
      signal.throwIfAborted();
      if(JSON.stringify(recheck(select))!==JSON.stringify(allowed))throw Error('memory_changed');
    };
    const draft=await coordinate(db,{title:'实验复测'+(/风险/.test(question)?'风险':''),due:null,date:today(),
      experiment:{runs:[baseline,candidate],delta,labels:changes.map(c=>c.label)}},allowed,false,signal,check,undefined,progress);
    if(draft.reason)return facts.join('\n')+'\n'+draft.reason;
    // Compile only the approved, dependency-free read. Never execute arbitrary task text.
    const first=draft.specs[0];
    if(!draft.reads?.length||draft.reads.length!==rows.length||first.title!==proofTitle||first.requires.length||!rows.every(r=>first.criterion.includes(r.id)))throw Error('review');
    const proofs=[];
    for(const [i,step] of draft.reads.entries()){
      const row=rows[i];
      if(step.args.run!==row.id)throw Error('review');
      check();
      const proof=await executor.execute(step);
      check();
      if(JSON.stringify(proof.info)!==JSON.stringify(row))throw Error('invalid_result');
      proofs.push(row.id+' 正确 '+proof.correct+'/'+row.n);
    }
    team=draft;
    return [...facts,'已核对预测证据 · '+proofs.join('，'),'建议 · 下一步验证计划（尚未训练或复测）',
      ...draft.specs.map((s,i)=>(i+1)+'. '+s.title+(i===0?'（已核对）':'')+' · '+s.criterion)].join('\n');
  }
  let answer:string;
  try{answer=await span('Research',req.disconnectDemo?'演示断线':'核对实验',()=>investigate(intent));
    if(req.disconnectDemo)answer='故障注入演示 · 首次读取时模拟断线，重连后使用真实公开数据。\n'+answer;}
  catch(e){
    failure(signal.aborted?signal.reason:e);
    const reason=signal.aborted?'本轮已停止或超时':errors[e instanceof Error?e.message:'']??'无法完成本机协作，请检查 Python MCP 环境与公开样例';
    answer=reason+'。已停止后续步骤，未生成未经核验的结论。';
  }finally{await executor.close();}
  const research={requestId,mode,events:executor.events,sources};
  if(!signal.aborted||signal.reason?.name==='TimeoutError')
    db.recordTeam(thread,question,answer,JSON.stringify({research,team,cloud:false,tools:[],units:0}));
  return answer;
}
