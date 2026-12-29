import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {McpError,ErrorCode} from '@modelcontextprotocol/sdk/types.js';
import {z} from 'zod';

import {span,retried} from './trace.js';
import {backoff} from './resilience.js';
export const ids=['cnn-lstm-unweighted','cnn-lstm-balanced'] as const;
const id=z.enum(ids);
const single=z.strictObject({run:id});
const pair=z.strictObject({baseline:id,candidate:id}).refine(x=>x.baseline!==x.candidate);
const ratio=z.number().min(0).max(1),count=z.int().nonnegative(),sha=z.string().regex(/^[a-f0-9]{64}$/);
const info=z.strictObject({id,n:count.positive(),macro_f1:ratio,accuracy:ratio,weight:z.enum(['uniform','balanced']),manifest:sha,predictions:sha});
const mismatch=z.strictObject({comparable:z.literal(false),issues:z.array(z.enum(['project_id','task','dataset_snapshot_id','eval_protocol_version','metric_registry_version','test_n','label_names','split_fingerprint','metric_definition_versions','samples'])).min(1)});
const changes=z.strictObject({label:z.string().regex(/^[A-Z0-9-]{1,32}$/),n:count.positive(),before:count,after:count}).refine(r=>r.before<=r.n&&r.after<=r.n);
const token=z.string().regex(/^[\w.-]{1,120}$/);
const inputs={list_runs:z.strictObject({}),get_run:single,compare_runs:pair,get_review:pair,get_evidence:single};
const outputs={
  list_runs:z.strictObject({runs:z.tuple([info,info])}).refine(r=>r.runs.every((a,i)=>a.id===ids[i])),
  get_run:z.strictObject({info,snapshot:token,protocol:token,split:sha}),
  compare_runs:z.union([mismatch,z.strictObject({comparable:z.literal(true),baseline:info,candidate:info,macro_delta:z.number(),accuracy_delta:z.number()})
    .refine(x=>x.baseline.n===x.candidate.n&&Math.abs(x.candidate.macro_f1-x.baseline.macro_f1-x.macro_delta)<1e-10&&Math.abs(x.candidate.accuracy-x.baseline.accuracy-x.accuracy_delta)<1e-10)]),
  get_review:z.union([mismatch,z.strictObject({comparable:z.literal(true),baseline:id,candidate:id,lowest:changes,highest:changes})]),
  get_evidence:z.strictObject({info,correct:count,source:z.string()})
    .refine(x=>x.source==='examples/public-traffic-class-weight/experiments/'+x.info.id+'/predictions.jsonl'&&Math.abs(x.correct/x.info.n-x.info.accuracy)<1e-10)
};
export type Tool=keyof typeof inputs;
type Result<T extends Tool>=z.infer<(typeof outputs)[T]>;
export type Event={tool:Tool;state:'执行中'|'已验证'|'重连'|'失败';ms:number};
export function parameters(tool:Tool,raw:unknown){
  if(!Object.hasOwn(inputs,tool))throw Error('denied');
  const parsed=inputs[tool].safeParse(raw);
  if(!parsed.success)throw Error('invalid_args');
  return parsed.data;
}
export function verify<T extends Tool>(tool:T,args:Record<string,unknown>,raw:unknown):Result<T>{
  const parsed=outputs[tool].safeParse(raw);
  if(!parsed.success)throw Error('invalid_result');
  const r=parsed.data;
  if('info' in r&&r.info.id!==args.run)throw Error('invalid_result');
  if('baseline' in r){
    const a=typeof r.baseline==='string'?r.baseline:r.baseline.id;
    const b=typeof r.candidate==='string'?r.candidate:r.candidate.id;
    if(a!==args.baseline||b!==args.candidate)throw Error('invalid_result');
  }
  return r as Result<T>;
}
export function localTransport(){
  return new StdioClientTransport({command:process.env.OBRIT_MCP_PYTHON||(process.platform==='win32'?'python':'python3'),
    args:['-I','-B','-X','utf8',fileURLToPath(new URL('../runreview_mcp.py',import.meta.url))],
    maxBufferSize:131072,stderr:'ignore'});
}

// One capability set and one memo per workflow. No caller-supplied process or path over HTTP.
export class Executor{
  private client?:Client;
  private opening?:Promise<Tool[]>;
  private tools=new Set<Tool>();
  private memo=new Map<string,Promise<unknown>>();
  private completed=new Set<string>();
  readonly events:Event[]=[];
  constructor(private grants:readonly Tool[],private signal:AbortSignal,private notify:(event:Event)=>void=()=>{},
    private transport=localTransport,private timeout=8000){}
  async close(){
    const client=this.client;
    this.client=undefined;
    this.tools.clear();
    await client?.close();
  }
  async discover(){
    if(this.opening)return this.opening;
    this.opening=this.connect();
    try{return await this.opening;}finally{this.opening=undefined;}
  }
  private async connect(){
    this.signal.throwIfAborted();
    if(!this.client){
      const client=this.client=new Client({name:'obrit',version:'1.0'});
      try{
        const options={signal:this.signal,timeout:12000};
        await client.connect(this.transport(),options);
        const list=await client.listTools({},options);
        for(const tool of this.grants){
          const item=list.tools.find(t=>t.name===tool);
          if(item&&Object.hasOwn(inputs,tool)&&item.inputSchema.type==='object')this.tools.add(tool);
        }
      }catch(e){await this.close();throw e;}
    }
    return [...this.tools];
  }
  // Dependencies are opaque successful step IDs, never paths or instructions.
  async execute<T extends Tool>(step:{key:string;tool:T;args:unknown;requires:string[]}):Promise<Result<T>>{
    this.signal.throwIfAborted();
    const {tool,key}=step;
    return span('Executor','执行只读工具',async()=>{
    if(!this.grants.includes(tool))throw Error('denied');
    if(!step.requires.every(k=>this.completed.has(k)))throw Error('dependency');
    const args=parameters(tool,step.args);
    const signature=JSON.stringify([tool,args]);
    const old=this.signatures.get(key);
    if(old&&old!==signature)throw Error('duplicate');
    this.signatures.set(key,signature);
    if(!this.memo.has(signature))this.memo.set(signature,this.invoke(tool,args));
    const result=await this.memo.get(signature)!;
    this.completed.add(key);
    return result as Result<T>;
    },undefined,tool);
  }
  private signatures=new Map<string,string>();
  private async invoke<T extends Tool>(tool:T,args:Record<string,unknown>){
    const start=performance.now();
    const event=(state:Event['state'])=>{
      const e={tool,state,ms:Math.round(performance.now()-start)};
      this.events.push(e);this.notify(e);
    };
    event('执行中');
    for(let attempt=0;;attempt++){
      try{
        const verified=await span('MCP','调用工具',async()=>{
        if(!(await this.discover()).includes(tool))throw Error('unavailable');
        const response=await this.client!.callTool({name:tool,arguments:args},undefined,{signal:this.signal,timeout:this.timeout});
        this.signal.throwIfAborted();
        if(response.isError)throw Error('tool_error');
        if(!Array.isArray(response.content))throw Error('invalid_result');
        const block=response.content[0];
        let raw:unknown=response.structuredContent;
        if(!raw&&block?.type==='text'&&response.content.length===1){
          try{raw=JSON.parse(block.text);}catch{throw Error('invalid_result');}
        }
        return verify(tool,args,raw);
        },undefined,tool);
        event('已验证');
        return verified;
      }catch(e){
        const timeout=e instanceof McpError&&e.code===ErrorCode.RequestTimeout;
        const transient=timeout||(e instanceof McpError&&e.code===ErrorCode.ConnectionClosed);
        if(!attempt&&transient&&!this.signal.aborted){
          retried(Error(timeout?'timeout':'disconnect'));
          event('重连');await this.close();await backoff(attempt,this.signal);continue;
        }
        event('失败');this.signal.throwIfAborted();
        if(transient)throw Error(timeout?'timeout':'disconnect');
        throw e;
      }
    }
  }
}
