import type {DatabaseSync} from 'node:sqlite';
import type {Memories} from './memory.js';
import {continuation,excluded,focus,goalRequest,personal} from './router.js';
import {hybrid,retrieveFacts,topics,type Entry} from './retrieval.js';

type Embed=(input:string[])=>Promise<{vectors:number[][];tokens:number;units:number}>;
const follow=/^(那|这样|如果|要是|这个|这些|基于此|接下来|具体|继续|再说|还有|然后|上面|刚才|下一步|它|该怎么)/;
export const privatePattern=/密码|密钥|验证码|身份证|银行卡|token|api.?key|sk-|https?:|@|\d{11}/i;
const embedVersion='text-embedding-v4:512:1';

export class MemoryManager{
  constructor(private db:DatabaseSync,private memory:Memories){
    db.exec('CREATE TABLE IF NOT EXISTS fact_vectors(version INTEGER PRIMARY KEY REFERENCES preferences(version) ON DELETE CASCADE, model TEXT NOT NULL, vec BLOB NOT NULL)');
    db.exec('PRAGMA foreign_keys=ON');
    db.exec(`CREATE TRIGGER IF NOT EXISTS clear_old_vector AFTER INSERT ON preferences
      BEGIN DELETE FROM fact_vectors WHERE version IN (SELECT version FROM preferences WHERE name=NEW.name AND version<>NEW.version); END`);
  }
  // History supplies topic names only. Never replay historical values into retrieval.
  route(thread:string,q:string){
    const skip={use:false,fields:[] as string[],goals:false};
    if(excluded(q))return skip;
    const rewrite=(s:string)=>{
      const explicit=focus(s);
      if(/投递|求职计划|实习计划/.test(s)&&explicit.length<2)return [...new Set([...explicit,...topics(s)])];
      return explicit;
    };
    const direct=rewrite(q);
    const goals=goalRequest(q)&&(!direct.length||/简报|任务|计划|进度|规划|安排|投递|面试|校招|待办|日程|复盘/.test(q));
    const exact=this.db.prepare('SELECT name FROM preferences WHERE name=? LIMIT 1').get(q.trim());
    const current=!!exact||personal(q);
    const shortFollow=continuation(q);
    if(thread&&shortFollow){
      const rows=this.db.prepare('SELECT question FROM chats WHERE thread=? ORDER BY id DESC LIMIT 6').all(thread);
      for(const row of rows){
        const prior=String(row.question).trim();
        if(excluded(prior))break;
        const specific=rewrite(prior);
        const keys=specific.length?specific:topics(prior);
        if(keys.length&&(personal(prior)||goalRequest(prior))){
          const fields=direct.length?direct:keys;
          return {use:true,fields,goals:goals||(!direct.length&&goalRequest(prior))};
        }
        if(!continuation(prior))break;
      }
    }
    if(!current&&!goals)return skip;
    if(exact)return {use:true,fields:[String(exact.name)],goals:false};
    return {use:true,fields:direct.length?direct:topics(q),goals};
  }
  resolve(thread:string,q:string){return this.route(thread,q).fields;}
  // Carry a hypothetical offset, not a graduation year. Recompute against today's live fact.
  timeline(thread:string,q:string,date:string){
    if(excluded(q)||!follow.test(q.trim())||!/(还有多久|还剩多久|还有多少时间|还剩多少时间|还有几个月|还剩几个月)/.test(q)||
       /秋招|春招|申请|实习|截止|入职|考试|答辩/.test(q))return null;
    const recent=this.db.prepare('SELECT question FROM chats WHERE thread=? ORDER BY id DESC LIMIT 6').all(thread);
    let shift:number|undefined;
    for(const row of recent){
      const prior=String(row.question);
      if(excluded(prior)||/取消假设|正常毕业|按原计划/.test(prior))break;
      const m=prior.match(/(提前|推迟|延后|延期)(?:毕业)?(半年|一个学期|一学期|一年|两年|[12]年)/);
      if(m&&shift===undefined)shift=(m[1]==='提前'?-1:1)*(/半年|学期/.test(m[2])?6:/两年|2年/.test(m[2])?24:12);
      if(/毕业|哪届|哪一届/.test(prior)){
        if(!m&&shift===undefined&&/提前|延期|推迟/.test(prior))return '你想按提前一个学期还是提前一年来算？';
        const value=this.memory.active(date).find(f=>f.name==='毕业届别')?.value;
        if(!value||!/^20\d\d届$/.test(value))return null;
        const total=Number(value.slice(0,4))*12+5+(shift??0);
        const months=total-Number(date.slice(0,4))*12-Number(date.slice(5,7))+1;
        const label=Math.floor(total/12)+' 年 '+(total%12+1)+' 月';
        return '按'+value+'、6 月毕业'+(shift?'和刚才的假设':'')+'估算，目标是 '+label+'，'+
          (months>0?'从本月算约剩 '+months+' 个月。':months===0?'就在本月。':'该月份已过。')+'实际日期以学校安排为准。';
      }
      if(!continuation(prior)&&!m)break;
    }
    return null;
  }
  facts(thread:string,q:string,date:string,dense:string[]=[]){
    return syncSpan('Memory','检索记忆',()=>{
      const route=this.route(thread,q);
      const rows=route.use?retrieveFacts(q,this.memory.active(date),route.fields,dense):[];
      recall(rows,route.use);
      return rows;
    });
  }
  // At most nine uncached documents per request, plus the query. Reuse only live versions.
  async semantic(thread:string,q:string,date:string,run:Embed){
    if(privatePattern.test(q)||Buffer.byteLength(q)>7000)throw Error('blocked');
    const route=this.route(thread,q);
    if(!route.use)return {dense:[] as string[],units:0,tokens:0,cached:0};
    this.db.prepare('DELETE FROM fact_vectors WHERE version IN (SELECT version FROM preferences WHERE expires<?)').run(date);
    const rows=this.db.prepare('SELECT p.version,p.name,p.value,v.vec FROM preferences p LEFT JOIN fact_vectors v ON v.version=p.version AND v.model=? WHERE p.version IN (SELECT max(version) FROM preferences GROUP BY name) AND (p.expires IS NULL OR p.expires>=?) ORDER BY p.version DESC').all(embedVersion,date)
      .map(r=>({version:Number(r.version),name:String(r.name),text:String(r.name)+' · '+String(r.value),vec:r.vec}))
      .filter(r=>(!route.fields.length||route.fields.includes(r.name))&&r.name!=='性别'&&r.text.length<=240&&!privatePattern.test(r.text));
    if(!rows.length)return {dense:[] as string[],units:0,tokens:0,cached:0};
    const keys=route.fields;
    const missing=rows.filter(r=>!r.vec).sort((a,b)=>Number(keys.includes(b.name))-Number(keys.includes(a.name))).slice(0,9);
    const result=await run([q,...missing.map(r=>r.text)]);
    const [query,...vectors]=result.vectors;
    if(vectors.length!==missing.length||result.vectors.some(v=>v.length!==512||!v.every(Number.isFinite)))throw Error('dimension');
    const store=this.db.prepare('INSERT OR REPLACE INTO fact_vectors SELECT version,?,? FROM preferences WHERE version=? AND name=? AND name||\' · \'||value=?');
    const scored:{name:string;score:number}[]=[];
    for(const r of rows){
      const index=missing.indexOf(r);
      if(index>=0){
        r.vec=Buffer.from(new Float32Array(vectors[index]).buffer);
        store.run(embedVersion,r.vec,r.version,r.name,r.text);
      }
      if(!(r.vec instanceof Uint8Array)||r.vec.byteLength!==512*4)continue;
      const v=new Float32Array(Uint8Array.from(r.vec).buffer);
      const score=query.reduce((s,x,i)=>s+x*v[i],0)/(Math.hypot(...v)*Math.hypot(...query));
      if(score>=0.50)scored.push({name:r.name,score});
    }
    return {dense:scored.sort((a,b)=>b.score-a.score).slice(0,5).map(x=>x.name),
      units:result.units,tokens:result.tokens,cached:rows.filter(r=>r.vec).length};
  }
  relevantGoals(thread:string,q:string){
    if(!this.route(thread,q).goals)return [];
    const fields=this.resolve(thread,q);
    const rows=this.db.prepare(`SELECT id,title,due,(SELECT body FROM notes WHERE goal=g.id ORDER BY id DESC LIMIT 1) latest
      FROM goals g WHERE done=0 ORDER BY due,id LIMIT 10`).all();
    const candidates=rows.map(r=>({id:String(r.id),text:r.title+' '+(r.latest??'')}));
    if(!candidates.length)return [];
    const hits=hybrid(q+' '+fields.join(' '),candidates);
    return hits.slice(0,3).map(h=>rows.find(r=>String(r.id)===h.id)!)
      .filter(r=>!privatePattern.test(String(r.title)+' '+String(r.latest??'')))
      .map(r=>({id:r.id,title:String(r.title).slice(0,120),due:r.due,latest:String(r.latest??'').slice(0,200)}));
  }
  clearVectors(){this.db.exec('DELETE FROM fact_vectors');}
  cacheCount(){return Number(this.db.prepare('SELECT count(*) n FROM fact_vectors').get()!.n);}
  episodes(q:string){
    const rows:Entry[]=[];
    for(const r of this.db.prepare("SELECT n.id,n.body,g.id AS goal,g.title,datetime(n.created,'+8 hours') stamp FROM notes n JOIN goals g ON n.goal=g.id ORDER BY n.id DESC LIMIT 300").all()){
      rows.push({id:'进度 #'+r.goal+' · '+r.stamp,text:r.title+' · '+r.body});
    }
    const stages:Record<string,string>={block:'暂停',reject:'退回',accept:'验收通过',resume:'恢复',submit:'提交证据'};
    for(const r of this.db.prepare("SELECT * FROM plan_log WHERE action IN ('block','reject','accept','resume','submit') ORDER BY created DESC,revision DESC LIMIT 300").all()){
      const p=JSON.parse(String(r.state)),t=p.tasks[Number(r.step)];
      rows.push({id:'计划 #'+r.goal+' · 版本 '+r.revision,text:[p.title,t.title,stages[String(r.action)],t.reason].filter(Boolean).join(' · ')});
    }
    for(const r of this.db.prepare('SELECT name,goal,specs FROM skills WHERE approved=1').all()){
      rows.push({id:'技能 #'+r.goal,text:r.name+' · '+JSON.parse(String(r.specs)).map((s:{title:string})=>s.title).join(' → ')});
    }
    const key=q.replace(/^(?:回顾|回忆|查历史|复盘)\s*/,'').trim();
    const hits=key?hybrid(key,rows):rows;
    return hits.slice(0,5).map(h=>'['+h.id+'] '+h.text.slice(0,360)).join('\n')||'没有匹配的进度、执行记录或已审核技能。';
  }
}

export class ContextBuilder{
  constructor(private memory:MemoryManager){}
  build(thread:string,q:string,date:string,allow:boolean,dense:string[]=[],budget=2000){
    const facts:{name:string;value:string}[]=[];
    const sources:{name:string;routes:string[]}[]=[];
    if(allow)for(const {name,value,routes} of this.memory.facts(thread,q,date,dense)){
      const next={name,value};
      if(privatePattern.test(name+' '+value)||value.length>300||JSON.stringify({facts:[...facts,next],goals:[]}).length>budget)continue;
      facts.push(next);sources.push({name,routes});
    }
    const goals=allow?this.memory.relevantGoals(thread,q):[];
    while(goals.length&&JSON.stringify({facts,goals}).length>budget)goals.pop();
    return {facts,sources,goals};
  }
}

import {syncSpan,recall} from './trace.js';
