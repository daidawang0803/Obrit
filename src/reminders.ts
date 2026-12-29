import type {DatabaseSync} from 'node:sqlite';

export const defaults={enabled:true,start:'22:00',end:'08:00'};
type Policy=typeof defaults & {adaptive?:boolean};
export function quiet(clock:string,p:Policy){
  if(p.start===p.end)return false;
  return p.start<p.end?clock>=p.start&&clock<p.end:clock>=p.start||clock<p.end;
}
export function priority(days:number,important:boolean,deferrals:number){
  const urgent=days<=0;
  const penalty=Math.min(3,deferrals)*12;
  const score=(days<0?85:urgent?80:45)+(important?50:0)-penalty;
  const reason=[days<0?'已逾期':urgent?'今天截止':'明天截止'];
  if(important)reason.push('已标重要');
  if(deferrals)reason.push('近 7 天推迟 '+deferrals+' 次');
  return {score,reason:reason.join(' · '),highlight:important||urgent||deferrals<2};
}
function shanghai(at:number){
  const stamp=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'}).format(new Date(at));
  return {date:stamp.slice(0,10),time:stamp.slice(-5)};
}
export class Reminders{
  constructor(private db:DatabaseSync){
    db.exec(`CREATE TABLE IF NOT EXISTS important_goals(goal INTEGER PRIMARY KEY REFERENCES goals(id));
    CREATE TABLE IF NOT EXISTS reminder_policy(id INTEGER PRIMARY KEY CHECK(id=1),settings TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS reminder_feedback(
      goal INTEGER REFERENCES goals(id),due TEXT,at INTEGER,action TEXT,until INTEGER,
      PRIMARY KEY(goal,due,at));`);
  }
  flag(id:number,important:boolean){
    if(typeof important!=='boolean'||!this.db.prepare('SELECT id FROM goals WHERE id=? AND done=0').get(id))
      throw Error('请检查进行中的目标');
    if(important)this.db.prepare('INSERT OR IGNORE INTO important_goals VALUES(?)').run(id);
    else this.db.prepare('DELETE FROM important_goals WHERE goal=?').run(id);
  }
  configure(p:Policy){
    const clock=(s:unknown)=>typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s);
    if(!p||(p.adaptive!==undefined&&typeof p.adaptive!=='boolean')||typeof p.enabled!=='boolean'||!clock(p.start)||!clock(p.end))throw Error('请检查免打扰时间');
    this.db.prepare('INSERT OR REPLACE INTO reminder_policy VALUES(1,?)')
      .run(JSON.stringify({enabled:p.enabled,start:p.start,end:p.end,adaptive:p.adaptive===true}));
  }
  // Derive one visible inbox item per goal; polling never inserts new events.
  inbox(at=Date.now()){
    const row=this.db.prepare('SELECT settings FROM reminder_policy').get();
    const policy:Policy=row?JSON.parse(String(row.settings)):defaults;
    const {date,time}=shanghai(at);
    const rows=this.db.prepare(`SELECT g.id,g.title,g.due,
      EXISTS(SELECT 1 FROM important_goals p WHERE p.goal=g.id) important,
      (SELECT count(*) FROM reminder_feedback f WHERE g.id=f.goal AND f.due=g.due AND f.action='later' AND f.at>=? AND f.at<=?) deferrals,
      (SELECT until FROM reminder_feedback f WHERE g.id=f.goal AND g.due=f.due ORDER BY at DESC LIMIT 1) wake
      FROM goals g WHERE done=0 AND due<=date(?, '+1 day') ORDER BY due,id`).all(at-7*86400000,at,date);
    const paused=quiet(time,policy);
    const items=policy.enabled?rows.filter(g=>Number(g.wake)<=at).map(g=>({
      id:Number(g.id),title:String(g.title),due:String(g.due),important:!!g.important,
      ...priority((Date.parse(String(g.due))-Date.parse(date))/86400000,!!g.important,Number(g.deferrals))
    })):[];
    if(policy.adaptive)items.sort((a,b)=>b.score-a.score);
    else for(const g of items)g.highlight=true;
    return {policy,date,paused,items,delayed:rows.length-items.length};
  }
  respond(id:number,due:string,action:string,at=Date.now()){
    if(action!=='later'&&action!=='seen')throw Error('请检查提醒选项');
    const {date,items}=this.inbox(at);
    if(!items.some(g=>g.id===id&&g.due===due))throw Error('请刷新查看最新提醒');
    const until=action==='later'?at+3600000:Date.parse(date+'T00:00:00+08:00')+86400000;
    this.db.prepare('INSERT INTO reminder_feedback(goal,due,at,action,until) VALUES(?,?,?,?,?)')
      .run(id,due,at,action,until);
  }
}
