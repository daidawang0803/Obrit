import {recheck} from './trace.js';
import {canAnalyze} from './assist.js';
import {coordinate,type Progress,type Runner} from './team.js';
import {Journal,today} from './store.js';

// No model call just to classify a greeting, lookup or a quoted planning instruction.
export function needsTeam(question:string){
  const q=question.trim().replace(/\s/g,'');
  if(!canAnalyze(question)||q.length>900||
     /^(查资料|查记忆|回顾|查看|显示|解释|介绍|什么是|如何理解|请记住|能否解释|如何制定|怎样制定|怎么制定|我(?:正在|已经|刚刚|之前|昨天|上周))|(?:制定|制订|设计|拟定|拆解|规划)(?:好|完)?(?:了|过)|(?:介绍|解释|评价|检查|看看|点评).{0,8}(?:制定|制订|设计|拟定)|不要|不想|不用|无需|不需要|别帮|不必|别再|别用|禁止|拒绝|取消|停止|单[个一]?(?:模型|智能体|Agent)|仅回答|只回答|只需|只要|[“”「」"]|(?:计划|规划)(是什么|在哪|进度如何|完成了吗)|怎么写|怎么做[？?]?$|能不能介绍/i.test(q))return false;
  const request=/制定|制订|拟定|设计|拆解|分解|分阶段|安排一下|规划一下|请规划|帮我.{0,12}(安排|规划|做|写|列|准备)|给我.{0,8}(份|个)|请.{0,8}(做|写|规划|安排)|多(?:个)?(?:Agent|智能体)协作/i.test(q);
  const plan=/计划|规划|路线图|执行方案|任务拆解|步骤|排期|时间表|分阶段|拆解|分解/.test(q);
  const complex=/[0-9一二三四五六七八九十两半几]+个?(天|周|个月|月|星期|阶段)|一个月|未来|接下来|分阶段|里程碑|依赖|验收|风险|结合|根据|并制定|并制订|并且|同时|拆解|分解|详细|多(?:个)?(?:Agent|智能体)协作/i.test(q);
  return request&&plan&&complex;
}

type Request={thread:string;question:string;cloud:boolean;share:boolean};
export async function chatTeam(db:Journal,req:Request,signal:AbortSignal,progress?:Progress,override?:Runner){
  const {thread,question,cloud,share}=req;
  if(!needsTeam(question))return;
  const select=()=>share?db.builder.build(thread,question,today(),true).facts
    .filter(f=>f.name!=='性别'&&f.name.length<=30&&f.value.length<=120&&canAnalyze(f.name+f.value)).slice(0,5):[];
  const allowed=select();
  const check=()=>{
    if(JSON.stringify(recheck(select))!==JSON.stringify(allowed))throw Error('请重新提问，相关记忆已变化');
  };
  const team=await coordinate(db,{title:question,due:null,date:today()},allowed,cloud,signal,check,override,progress);
  signal.throwIfAborted();
  check();
  const answer=team.reason||['计划草案 · '+team.specs.length+' 步',...team.specs.map((s,i)=>
    (i+1)+'. '+s.title+(s.requires.length?'　（依赖步骤 '+s.requires.join('、')+'）':'')+'\n验收材料　'+s.criterion)].join('\n\n');
  // The draft is local conversation history only. Never feed it into memory extraction or replay.
  db.recordTeam(thread,question,answer,JSON.stringify({team,cloud,tools:[],units:team.units}));
  return answer;
}
