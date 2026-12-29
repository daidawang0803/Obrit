import {DatabaseSync} from 'node:sqlite';
import {Plans,text,validateSpecs} from './plans.js';

// Exercise the template on disposable data. Never copy approvals or files.
function regression(specs:ReturnType<typeof validateSpecs>){
  const db=new DatabaseSync(':memory:');
  try{
    db.exec("CREATE TABLE goals(id INTEGER PRIMARY KEY,title TEXT,due TEXT,done INTEGER); INSERT INTO goals VALUES(1,'模拟复用','2030-01-15',0)");
    const plans=new Plans(db);
    let revision=0;
    const apply=(action:string,index?:number)=>{
      const p=plans.apply(1,{revision,action,index,specs,file:'sample',content:'YQ=='},'2030-01-01');
      revision=p.revision;
      return p;
    };
    const draft=apply('draft');
    if(draft.approved||draft.tasks.some(t=>t.artifact||t.stage!=='pending'))throw Error('请检查模板状态');
    apply('approve');
    for(let i=0;i<specs.length;i++){
      apply('start',i);apply('submit',i);apply('accept',i);
    }
    plans.canFinish(1);
  }finally{db.close();}
}

export class Skills{
  constructor(private db:DatabaseSync,private plans:Plans){
    db.exec('CREATE TABLE IF NOT EXISTS skills(id INTEGER PRIMARY KEY,goal INTEGER REFERENCES goals(id),name TEXT UNIQUE,specs TEXT,approved INTEGER DEFAULT 0)');
  }
  list(){
    return this.db.prepare('SELECT * FROM skills ORDER BY id DESC').all().map(r=>({id:Number(r.id),goal:Number(r.goal),name:String(r.name),approved:Boolean(r.approved),specs:validateSpecs(JSON.parse(String(r.specs)))}));
  }
  propose(goal:number,name:string,feedback:string){
    const plan=this.plans.read(goal);
    if(!plan)throw Error('请先完成一份执行计划');
    this.plans.canFinish(goal);
    const specs=validateSpecs(plan.tasks);
    if(specs.length>=16)throw Error('请从少于 16 步的计划生成复盘模板');
    specs.push({title:'复核上次反馈',criterion:text(feedback,240),requires:specs.map((_,i)=>i+1)});
    const result=this.db.prepare('INSERT OR IGNORE INTO skills(goal,name,specs) VALUES(?,?,?)')
      .run(goal,text(name,80),JSON.stringify(validateSpecs(specs)));
    if(!result.changes)throw Error('请更换技能名称或复核步骤名称');
  }
  learn(goal:number){
    // Called inside goal completion, after canFinish verified every artifact.
    const plan=this.plans.read(goal);
    if(!plan?.approved)return;
    const specs=JSON.stringify(validateSpecs(plan.tasks));
    if(this.db.prepare('SELECT 1 FROM skills WHERE specs=?').get(specs))return;
    for(const r of this.db.prepare('SELECT id FROM goals WHERE done=1 AND id<>?').all(goal)){
      const previous=this.plans.read(Number(r.id));
      if(!previous?.approved||previous.tasks.some(t=>t.stage!=='done'))continue;
      if(JSON.stringify(validateSpecs(previous.tasks))!==specs)continue;
      const name='重复流程 · '+plan.tasks[0].title.slice(0,48)+' #'+goal;
      this.db.prepare('INSERT OR IGNORE INTO skills(goal,name,specs) VALUES(?,?,?)').run(goal,name,specs);
      return;
    }
  }
  approve(id:number){
    const item=this.list().find(s=>s.id===id&&!s.approved);
    if(!item)throw Error('请检查候选技能');
    regression(item.specs);
    this.db.prepare('UPDATE skills SET approved=1 WHERE id=?').run(id);
  }
  use(goal:number,id:number,date:string){
    const item=this.list().find(s=>s.id===id&&s.approved);
    if(!item)throw Error('请先审核技能');
    this.plans.apply(goal,{revision:0,action:'draft',specs:item.specs},date);
  }
}
