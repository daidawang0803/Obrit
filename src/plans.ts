import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';

export function digest(data:Uint8Array|string){
  return createHash('sha256').update(data).digest('hex');
}
export function text(value:unknown,max=200){
  if(typeof value!=='string'||!value.trim()||value.length>max||value.includes('\0'))throw Error('请检查文本长度或空白内容');
  return value.trim();
}
export function decode(value:unknown){
  const encoded=text(value,1400000);
  const bytes=Buffer.from(encoded,'base64');
  if(bytes.toString('base64')!==encoded)throw Error('请重新选择文件');
  return bytes;
}
export type Spec={title:string;requires:number[];criterion:string};
type Stage='pending'|'running'|'blocked'|'review'|'done';
type Task=Spec & {stage:Stage;due:string;reason?:string;artifact?:string};
type Plan={revision:number;approved:boolean;goal:number;tasks:Task[];date:string;title:string;due:string};
export type Command={expectedGoal?:{title:string;due:string};action:string;revision:number;index?:number;specs?:Spec[];reason?:string;file?:string;content?:string;artifact?:string};

export function validateSpecs(value:unknown):Spec[]{
  if(!Array.isArray(value)||!value.length||value.length>16)throw Error('请提供 1 至 16 个任务');
  const titles=new Set<string>();
  return value.map((v,i)=>{
    const title=text(v?.title,140),criterion=text(v?.criterion,240);
    if(titles.has(title))throw Error('请使用不同的任务名');
    titles.add(title);
    const deps=v.requires;
    // One-based references to earlier rows enforce an acyclic dependency graph.
    if(!Array.isArray(deps)||new Set(deps).size!==deps.length||deps.some(d=>!Number.isInteger(d)||d<1||d>i))
      throw Error('请仅填写前面步骤的编号，不可重复或形成循环');
    return {title,criterion,requires:[...deps]};
  });
}
export function template(title:string):Spec[]{
  const kind=/实验|论文|研究/.test(title)?'research':/开发|代码|项目|软件/.test(title)?'code':'other';
  const steps={
    research:['记录基线与评价口径','运行对照实验','检查划分与数据快照','解释指标变化并复核结论'],
    code:['定义可运行的最小场景','实现主流程','准备回归用例','运行测试并整理交付说明'],
    other:['明确完成条件','执行第一轮并记录结果','回顾偏差并安排下一步']
  }[kind];
  const checks={
    research:['基线指标和样本范围','实验运行清单与指标','同口径核对记录','带来源的复盘报告'],
    code:['需求和验收清单','可审查的代码变更','覆盖关键路径的测试文件','测试结果与操作说明'],
    other:['可核对的目标清单','带日期的执行记录','完成结果与复盘材料']
  }[kind];
  return steps.map((title,i)=>({title,criterion:checks[i],requires:i===0?[]:i===3?[2,3]:steps.length===3?[i]:[1]}));
}
export function ready(tasks:Task[],i:number){
  return tasks[i].stage==='pending'&&tasks[i].requires.every(d=>tasks[d-1].stage==='done');
}
export class Plans{
  constructor(private db:DatabaseSync){
    db.exec(`CREATE TABLE IF NOT EXISTS plan_log(
      goal INTEGER REFERENCES goals(id),revision INTEGER,action TEXT,step INTEGER,
      state TEXT NOT NULL,created TEXT DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(goal,revision));
      CREATE TABLE IF NOT EXISTS artifacts(hash TEXT PRIMARY KEY, body BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS goal_files(
        goal INTEGER REFERENCES goals(id),hash TEXT REFERENCES artifacts(hash),label TEXT,kind TEXT,
        PRIMARY KEY(goal,hash));`);
  }
  read(id:number):Plan|null{
    const row=this.db.prepare('SELECT state FROM plan_log WHERE goal=? ORDER BY revision DESC LIMIT 1').get(id);
    return row?JSON.parse(String(row.state)):null;
  }
  view(){
    const plans=this.db.prepare('SELECT state FROM plan_log WHERE (goal,revision) IN (SELECT goal,max(revision) FROM plan_log GROUP BY goal)').all();
    return {plans:plans.map(r=>JSON.parse(String(r.state)) as Plan),
      events:this.db.prepare("SELECT goal,revision,action,step,datetime(created,'+8 hours') stamp FROM plan_log ORDER BY revision DESC").all(),
      files:this.db.prepare('SELECT goal,hash,label,kind FROM goal_files').all()};
  }
  file(id:number,hash:string){
    const row=this.db.prepare('SELECT body,label FROM goal_files JOIN artifacts USING(hash) WHERE goal=? AND hash=?').get(id,hash);
    if(!row||!(row.body instanceof Uint8Array)||digest(row.body)!==hash)throw Error('请补充可验证的证据文件');
    return {label:String(row.label),body:Buffer.from(row.body)};
  }
  attach(id:number,label:string,bytes:Uint8Array,kind:string){
    if(!bytes.length||bytes.length>1024*1024)throw Error('请选择 1 字节到 1 MiB 的文件');
    if(!this.db.prepare('SELECT id FROM goals WHERE id=? AND done=0').get(id))throw Error('没有这个进行中的目标');
    const name=text(label,200);
    const hash=digest(bytes);
    this.db.prepare('INSERT OR IGNORE INTO artifacts VALUES(?,?)').run(hash,bytes);
    this.db.prepare('INSERT OR IGNORE INTO goal_files VALUES(?,?,?,?)').run(id,hash,name,kind);
    return hash;
  }
  current(id:number){
    const p=this.read(id);
    const goal=this.db.prepare('SELECT title,due FROM goals WHERE id=? AND done=0').get(id);
    if(!p||p.title!==goal?.title||p.due!==goal.due)throw Error('请检查目标或重新规划');
    return p;
  }
  canFinish(id:number){
    const p=this.read(id);
    if(!p)return;
    const actual=this.db.prepare('SELECT title,due FROM goals WHERE id=?').get(id);
    if(p.title!==actual?.title||p.due!==actual.due)throw Error('请按最新目标重新规划');
    if(!p.approved||p.tasks.some(t=>t.stage!=='done'||!t.artifact))throw Error('请先完成计划中每项任务的证据验收');
    for(const t of p.tasks)this.file(id,t.artifact!);
  }
  apply(id:number,c:Command,date:string){
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const row=this.db.prepare('SELECT title,due FROM goals WHERE id=? AND done=0').get(id);
      if(!row)throw Error('没有这个进行中的目标');
      const original=this.read(id);
      if(c.revision!==(original?.revision??0))throw Error('请刷新，计划已更新，未重复执行');
      const due=String(row.due),title=String(row.title);
      if(c.action==='draft'&&c.expectedGoal&&(title!==c.expectedGoal.title||due!==c.expectedGoal.due))
        throw Error('请刷新，目标已变化，请重新生成草案');
      const p:Plan=original??{revision:0,approved:false,goal:id,tasks:[],date,due,title};
      const index=c.index??-1;
      if(c.action==='draft'){
        const specs=validateSpecs(c.specs??template(title));
        const depth:number[]=[];
        for(const s of specs)depth.push(1+Math.max(0,...s.requires.map(n=>depth[n-1])));
        const span=Math.max(0,Date.parse(due)-Date.parse(date));
        const prior=p.tasks;
        const tasks:Task[]=[];
        specs.forEach((s,i)=>{
          const old=prior[i];
          const unchanged=p.title===title&&old&&old.title===s.title&&old.criterion===s.criterion&&
            JSON.stringify(old.requires)===JSON.stringify(s.requires)&&s.requires.every(d=>tasks[d-1]?.stage==='done');
          const target=new Date(Date.parse(date)+span*depth[i]/Math.max(...depth)).toISOString().slice(0,10);
          tasks.push(unchanged&&old.stage==='done'?old:{...s,due:target<due?target:due,stage:'pending'});
        });
        Object.assign(p,{tasks,approved:false,date,due,title});
      }else{
        if(!original||p.title!==title||p.due!==due)throw Error('请按最新目标重新规划');
        if(c.action==='approve'&&!p.approved)p.approved=true;
        else{
          if(!p.approved||!Number.isInteger(index)||!p.tasks[index])throw Error('请先确认计划并选择任务');
          const t=p.tasks[index];
          if(c.action==='start'&&ready(p.tasks,index))t.stage='running';
          else if(c.action==='block'&&t.stage==='running'){t.reason=text(c.reason,500);t.stage='blocked';}
          else if(c.action==='resume'&&t.stage==='blocked')t.stage='running';
          else if(c.action==='submit'&&t.stage==='running'){
            const hash=c.artifact?text(c.artifact,64):this.attach(id,text(c.file),decode(c.content),'手动上传');
            this.file(id,hash);
            t.artifact=hash;t.stage='review';
          }else if(c.action==='accept'&&t.stage==='review'&&t.artifact){
            this.file(id,t.artifact);
            t.stage='done';delete t.reason;
          }else if(c.action==='reject'&&t.stage==='review'){
            t.reason=text(c.reason,500);t.stage='running';delete t.artifact;
          }else throw Error('请检查依赖或当前状态');
        }
      }
      p.revision++;
      this.db.prepare('INSERT INTO plan_log(goal,revision,action,step,state) VALUES(?,?,?,?,?)')
        .run(id,p.revision,c.action,index,JSON.stringify(p));
      this.db.exec('COMMIT');
      return p;
    }catch(e){this.db.exec('ROLLBACK');throw e;}
  }
}
