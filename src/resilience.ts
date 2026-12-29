import {setTimeout as sleep} from 'node:timers/promises';
import {category,retried} from './trace.js';

export function delayMs(attempt:number,random=Math.random){
  return Math.min(2000,100*2**attempt)+Math.floor(100*random());
}
export async function backoff(attempt:number,signal:AbortSignal){
  await sleep(delayMs(attempt),undefined,{signal});
}

export async function bounded<T>(signal:AbortSignal,ms:number,work:(signal:AbortSignal)=>Promise<T>){
  const combined=AbortSignal.any([signal,AbortSignal.timeout(ms)]);
  combined.throwIfAborted();
  // Await cooperative cleanup instead of abandoning a still-running paid request.
  try{const v=await work(combined);combined.throwIfAborted();return v;}
  catch(e){combined.throwIfAborted();throw e;}
}

// Only the optional, stateless embedding lookup is eligible for HTTP retries.
export class EmbeddingGuard{
  private failures=0;
  private until=0;
  private probing=false;
  constructor(private now=Date.now,private pause=backoff){}
  async request<T>(signal:AbortSignal,send:(s:AbortSignal)=>Promise<T>,timeout=10000){
    signal.throwIfAborted();
    if(this.until>this.now()||this.probing)throw Error('circuit');
    if(this.until)this.probing=true;
    try{
      for(let i=0;;i++){
        try{
          const result=await bounded(signal,timeout,send);
          this.failures=0;this.until=0;
          return result;
        }catch(e){
          signal.throwIfAborted();
          if(!['http429','http5xx','timeout'].includes(category(e)))throw e;
          if(++this.failures>=4){this.until=this.now()+30000;throw e;}
          if(i===2)throw e;
          retried(e);
          await this.pause(i,signal);
        }
      }
    }finally{this.probing=false;}
  }
}
export function httpStatus(status:number){
  if(status===429)throw Error('http429');
  if(status>=500&&status<=599)throw Error('http5xx');
  if(status<200||status>=300)throw Error('denied');
}
export function parseObject(raw:string){
  let value:unknown;
  try{value=JSON.parse(raw);}catch{throw Error('invalid_json');}
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('invalid_json');
  return value;
}
export function permittedTool(name:string,allowed:boolean){
  if(!allowed||name!=='read_journal')throw Error('invalid_tool');
}
