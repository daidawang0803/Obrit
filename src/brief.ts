import { Agent } from '@earendil-works/pi-agent-core';
import { createFauxCore, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import {defaults} from './profile.js';
import { Journal } from './store.js';

export function render(data: ReturnType<Journal['snapshot']>,profile=defaults) {
  const first = data.goals[0];
  return [
    profile.assistant+' · ' + data.date + '  本地简报',
    (profile.nickname?profile.nickname+'，':'')+(!first?'目前没有进行中的目标。':
      profile.style==='简洁'?'优先处理「'+first.title+'」。':
      profile.style==='导师'?'先拆解「'+first.title+'」：第一步能做什么？':'今天先看看「'+first.title+'」吧。'),
    ...data.goals.map(g => '#' + g.id + '  ' + g.due + '  ' + g.title + '  /  ' + (g.latest ?? '尚未记录进度')),
    ...data.prefs.map(p => p.name + ' · ' + p.value)
  ].join('\n');
}

// Exercise the real Pi tool loop with a deterministic, network-free model.
import {span} from './trace.js';
export async function brief(db: Journal,signal?:AbortSignal) {
  const model = createFauxCore({tokensPerSecond: 100000});
  model.setResponses([
    fauxAssistantMessage(fauxToolCall('read_journal',{}),{stopReason:'toolUse'}),
    context => {
      const result = context.messages.at(-1);
      if(result?.role !== 'toolResult' || result.isError || result.content[0]?.type !== 'text')
        throw Error('未取得日志');
      return fauxAssistantMessage(render(JSON.parse(result.content[0].text),db.identity()));
    }
  ]);
  const events: string[] = [];
  const agent = new Agent({
    streamFn:model.streamSimple,
    initialState:{
      model:model.getModel(),
      systemPrompt:'你是 Obrit，温和、简洁，只依据工具返回的事实整理今日简报。',
      tools:[{
        name:'read_journal',label:'读取目标与偏好',description:'读取当前用户的活动目标和最新偏好',
        parameters:{type:'object',properties:{},additionalProperties:false},
        execute:async()=>span('Executor','调用工具',async()=>({content:[{type:'text' as const,text:JSON.stringify(db.snapshot())}],details:{}}),undefined,'read_journal')
      }]
    }
  });
  agent.subscribe(event => {if(event.type==='tool_execution_end') events.push(event.toolName);});
  const abort=()=>agent.abort();
  signal?.throwIfAborted();
  signal?.addEventListener('abort',abort,{once:true});
  try{await agent.prompt('生成今日简报');signal?.throwIfAborted();}
  finally{signal?.removeEventListener('abort',abort);}
  const last = agent.state.messages.at(-1);
  if(last?.role !== 'assistant' || last.content[0]?.type !== 'text' || agent.state.errorMessage)
    throw Error(agent.state.errorMessage ?? '简报生成失败');
  const recent=db.research.all().slice(0,3).map(r=>
    '实验 · '+r.run+' · '+r.primary.key+' = '+r.primary.value+' ['+r.hash.slice(0,16)+']');
  const goals=db.snapshot().goals;
  const tasks=db.plans.view().plans.flatMap(p=>{
    if(!goals.some(g=>g.id===p.goal&&g.title===p.title&&g.due===p.due))return [];
    const next=p.tasks.find(t=>t.stage!=='done');
    const label={review:'待验收',blocked:'已暂停',running:'进行中',pending:'待开始',done:'已验收'};
    return ['#'+p.goal+' · '+(!p.approved?'计划待批准':next?label[next.stage]+' · '+next.title+' · '+next.due:'全部步骤已验收')];
  });
  return {text:[last.content[0].text,...tasks,...recent].join('\n'),events};
}
