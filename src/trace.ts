import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';

const actions={ask:'本机对话',cloud:'对话调度',team:'目标协作',assist:'单次分析',plan:'计划操作',review:'验收',
  remember:'保存记忆',undoMemory:'撤销记忆',forget:'移除记忆',acceptNew:'更新记忆',dismiss:'忽略候选',teamPreview:'协作预览',
  researchImport:'导入实验',researchLink:'关联实验',researchRead:'查看实验',brief:'今日简报'};
const tools=['list_runs','compare_runs','get_run','get_evidence','get_review','read_journal'];
const models=['qwen-plus','qwen-max','qwen-flash','text-embedding-v4','离线模拟','测试'];
const codes=['budget','token_budget','limit','timeout','disconnect','invalid','invalid_json','invalid_args','invalid_result',
  'denied','dependency','duplicate','unavailable','tool_error','review','incompatible','unknown','cancelled','circuit','blocked',
  'http429','http5xx','incomplete','credentials','memory_changed','failed','invalid_tool','rejected','interrupted'];
export function category(e:unknown){
  const m=e instanceof Error?e.message:'';
  if(e instanceof Error&&e.name==='AbortError')return 'cancelled';
  if(e instanceof Error&&e.name==='TimeoutError')return 'timeout';
  if(e instanceof Error&&'code' in e){
    if(e.code===-32001)return 'timeout';
    if(e.code===-32000)return 'disconnect';
  }
  if(e instanceof SyntaxError)return 'invalid_json';
  if(/请刷新|记忆已变化/.test(m))return 'memory_changed';
  if(/重复/.test(m))return 'duplicate';
  return codes.includes(m)?m:'failed';
}
type State='running'|'ok'|'failed'|'cancelled'|'interrupted'|'fallback';
type Node={id:string;parent:string|null;agent:string;action:string;start:number;end:number|null;ms:number;state:State;
  model:string;tool:string;sent:number;received:number;units:number;pending:number;retry:number;error:string;summary:string};
type RecordTrace={id:string;nodes:Node[];checkpoint:number;checks:number};
type Scope={trace:RecordTrace;node:Node;save:()=>void;budget:Budget};
const storage=new AsyncLocalStorage<Scope>();
// Repeated snapshot checks are synchronous and carry no billing or model calls.
export function recheck<T>(fn:()=>T){
  const s=storage.getStore();
  if(!s)return fn();
  s.trace.checks++;
  return storage.exit(fn);
}
export const traceId=()=>storage.getStore()?.trace.id??null;

export class Budget{
  private tokens=0;
  private units=0;
  private tickets=new Map<number,{tokens:number;units:number;node?:Node}>();
  constructor(private maxTokens=120000,private maxUnits=3000000){}
  check(tokens:number,units:number){
    if(this.tokens+tokens>this.maxTokens)throw Error('token_budget');
    if(this.units+units>this.maxUnits)throw Error('budget');
  }
  hold(id:number,tokens:number,units:number,model:string){
    const node=storage.getStore()?.node;
    this.tokens+=tokens;this.units+=units;
    this.tickets.set(id,{tokens,units,node});
    if(node){
      node.model=models.includes(model)?model:'其他模型';
      node.pending+=units;
      storage.getStore()?.save();
    }
  }
  settle(id:number,sent:number,received:number,units:number){
    const item=this.tickets.get(id);
    if(!item)return;
    this.tickets.delete(id);
    this.tokens+=sent+received-item.tokens;
    this.units+=units-item.units;
    const n=item.node;
    if(n){
      n.pending-=item.units;n.sent+=sent;n.received+=received;n.units+=units;
      storage.getStore()?.save();
    }
  }
}
export const budget=()=>storage.getStore()?.budget;
function make(agent:string,action:string,parent:string|null,model='',tool=''):Node{
  return {id:randomUUID(),parent,agent,action,start:performance.timeOrigin+performance.now(),end:null,ms:0,state:'running',
    model:models.includes(model)?model:'',tool:tools.includes(tool)?tool:'',sent:0,received:0,units:0,pending:0,retry:0,error:'',summary:''};
}
function stop(n:Node){
  n.end=performance.timeOrigin+performance.now();
  n.ms=Math.max(0,n.end-n.start);
  if(n.state==='running')n.state='ok';
}
export function failure(e:unknown){
  const s=storage.getStore();
  if(!s)return;
  const error=category(e);
  for(const n of [s.node,s.trace.nodes[0]]){
    if(n.error&&error==='failed')continue;
    n.error=error;n.state=error==='cancelled'?'cancelled':'failed';
  }
}
export function retried(e:unknown){
  const s=storage.getStore();
  if(s){s.node.retry++;s.node.error=category(e);s.save();}
}
export function fallback(e:unknown,kind:'本地检索'|'保留有效分支'|'重新规划'|'重新连接'|'复用已验证结果'){
  const s=storage.getStore();
  if(s){s.node.state='fallback';s.node.error=category(e);s.node.summary=kind;s.save();}
}
export function recall(rows:{routes:string[]}[],use:boolean){
  const s=storage.getStore();
  if(!s)return;
  const routes=['字段','全文','向量','千问'].filter(r=>rows.some(x=>x.routes.includes(r)));
  s.node.summary=use?'命中 '+rows.length+' 条 '+routes.join('、'):'本轮跳过个人记忆';
}
type Agent='Supervisor'|'Planner'|'Reviewer'|'Memory'|'Research'|'Executor'|'MCP'|'Chat'|'Model'|'Plan';
type Action='选择方案'|'并行规划'|'串行规划'|'时间优先'|'风险优先'|'委派'|'审核'|'选择记忆'|'检索记忆'|'核对实验'|'执行只读工具'|'调用工具'|'请求模型'|'请求向量'|'账户检查'|'协调规划'|'结果校验'|'审批'|'草案'|'更新状态'|'保存对话'|'生成简报'|'选择路由'|'演示断线'|'重试'|'协作分析';
function child(agent:Agent,action:Action,model?:string,tool?:string){
  const s=storage.getStore();
  if(!s)return;
  const node=make(agent,action,s.node.id,model,tool);
  s.trace.nodes.push(node);s.save();
  return {...s,node};
}
function failed(n:Node,e:unknown){
  n.error=category(e);
  n.state=n.error==='cancelled'?'cancelled':'failed';
}
// Pi streams start in streamFn and finish in a separate message_end callback.
export function modelCall(model:string){
  const s=child('Model','请求模型',model);
  return {
    run:<T>(fn:()=>T)=>s?storage.run(s,fn):fn(),
    end:(error?:unknown)=>{
      if(!s||s.node.end!==null)return;
      if(error)failed(s.node,error);
      stop(s.node);s.save();
    }
  };
}
export function syncSpan<T>(agent:Agent,action:Action,fn:()=>T,model?:string,tool?:string):T{
  const s=child(agent,action,model,tool);
  if(!s)return fn();
  return storage.run(s,()=>{
    try{return fn();}catch(e){failed(s.node,e);throw e;}
    finally{stop(s.node);s.save();}
  });
}
export async function span<T>(agent:Agent,action:Action,fn:()=>Promise<T>,model?:string,tool?:string):Promise<T>{
  const s=child(agent,action,model,tool);
  if(!s)return fn();
  return storage.run(s,async()=>{
    try{return await fn();}catch(e){failed(s.node,e);throw e;}
    finally{stop(s.node);s.save();}
  });
}

// Checkpoints contain controlled labels and numeric counters only. No prompt or arbitrary exception text.
export class Traces{
  constructor(private db:DatabaseSync){
    db.exec('CREATE TABLE IF NOT EXISTS agent_traces (id TEXT PRIMARY KEY, active INTEGER, body TEXT NOT NULL)');
  }
  recent(){
    return this.db.prepare('SELECT body FROM agent_traces ORDER BY rowid DESC LIMIT 100').all()
      .map(x=>JSON.parse(String(x.body)) as RecordTrace);
  }
  recover(){
    for(const row of this.db.prepare('SELECT body FROM agent_traces WHERE active=1').all()){
      const t=JSON.parse(String(row.body)) as RecordTrace;
      for(const n of t.nodes)if(n.end===null){
        n.state='interrupted';n.error='interrupted';n.end=Math.max(n.start,t.checkpoint??n.start);n.ms=n.end-n.start;n.summary='截至上次检查点，实际结束时间未知';
      }
      this.db.prepare('UPDATE agent_traces SET active=0,body=? WHERE id=?').run(JSON.stringify(t),t.id);
    }
  }
  async run<T>(op:string,fn:()=>Promise<T>){
    if(!Object.hasOwn(actions,op))return fn();
    const node=make('Obrit',actions[op as keyof typeof actions],null);
    const trace={id:randomUUID(),nodes:[node],checkpoint:node.start,checks:0};
    const write=this.db.prepare('INSERT INTO agent_traces VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET active=excluded.active,body=excluded.body');
    const save=()=>{trace.checkpoint=performance.timeOrigin+performance.now();write.run(trace.id,Number(node.end===null),JSON.stringify(trace));};
    save();
    return storage.run({trace,node,save,budget:new Budget()},async()=>{
      try{return await fn();}catch(e){failed(node,e);throw e;}
      finally{
        stop(node);save();
        this.db.exec('DELETE FROM agent_traces WHERE active=0 AND rowid NOT IN (SELECT rowid FROM agent_traces ORDER BY rowid DESC LIMIT 100)');
      }
    });
  }
}
