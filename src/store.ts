import {excluded} from './router.js';
import {Library} from './library.js';
import {Skills} from './skills.js';
import {Research} from './research.js';
import {Plans} from './plans.js';
import {Reminders} from './reminders.js';
import {MemoryManager,ContextBuilder} from './context.js';
import { Memories,type CityDecision } from './memory.js';
import { defaults,validateIdentity } from './profile.js';
import { DatabaseSync } from 'node:sqlite';

export function day(value: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value) || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0,10) !== value) throw Error('日期应为有效的 YYYY-MM-DD');
  return value;
}

export function today() {
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
}

import {Traces,budget,traceId} from './trace.js';
export class Journal {
  readonly traces:Traces;
  private db: DatabaseSync;
  readonly manager:MemoryManager;
  readonly builder:ContextBuilder;
  readonly memories:Memories;
  readonly reminders:Reminders;
  readonly plans:Plans;
  readonly research:Research;
  readonly skills:Skills;
  readonly library:Library;
  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS identity(id INTEGER PRIMARY KEY CHECK(id=1), settings TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS chats(
        id INTEGER PRIMARY KEY, thread TEXT NOT NULL, question TEXT NOT NULL, answer TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS billing(
        id INTEGER PRIMARY KEY, model TEXT, sent INTEGER, received INTEGER, units INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS goals(
        id INTEGER PRIMARY KEY, title TEXT NOT NULL, due TEXT NOT NULL, done INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS goal_steps(goal INTEGER PRIMARY KEY REFERENCES goals(id), step TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS notes(
        id INTEGER PRIMARY KEY, goal INTEGER REFERENCES goals(id), body TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS preferences(
        version INTEGER PRIMARY KEY, name TEXT, value TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS notifications(
        goal INTEGER REFERENCES goals(id), date TEXT, PRIMARY KEY(goal,date));
    `);
    if(!this.db.prepare("PRAGMA table_info(chats)").all().some(c=>c.name==='meta'))
      this.db.exec('ALTER TABLE chats ADD COLUMN meta TEXT');
    if(!this.db.prepare("PRAGMA table_info(chats)").all().some(c=>c.name==='trace_id'))
      this.db.exec('ALTER TABLE chats ADD COLUMN trace_id TEXT');
    this.traces=new Traces(this.db);
    this.memories=new Memories(this.db);
    this.memories.migrate(today());
    this.plans=new Plans(this.db);
    this.library=new Library(this.db);
    this.skills=new Skills(this.db,this.plans);
    this.manager=new MemoryManager(this.db,this.memories);
    this.builder=new ContextBuilder(this.manager);
    this.research=new Research(this.db,this.plans);
    this.reminders=new Reminders(this.db);
  }
  identity(){
    const row=this.db.prepare('SELECT settings FROM identity WHERE id=1').get();
    const current=row?validateIdentity(JSON.parse(String(row.settings))):defaults;
    return {...current,ready:!!row};
  }
  saveIdentity(value:unknown){
    const settings=validateIdentity(value);
    this.db.prepare('INSERT INTO identity VALUES(1,?) ON CONFLICT(id) DO UPDATE SET settings=excluded.settings')
      .run(JSON.stringify(settings));
  }
  // Costs use integer tenths of a micro-yuan. The ledger survives chat deletion.
  totals() {
    return this.db.prepare(`SELECT coalesce(sum(units),0) units, coalesce(sum(sent),0) sent,
      coalesce(sum(received),0) received, count(*)-count(sent) pending FROM billing`).get()!;
  }
  reserve(model:string,units:number,limit:number,tokens=34816) {
    budget()?.check(tokens,units);
    const row=this.db.prepare(`INSERT INTO billing(model,units)
      SELECT ?,? WHERE (SELECT coalesce(sum(units),0) FROM billing)+?<=?`).run(model,units,units,limit);
    if(!row.changes) throw Error('budget');
    const id=Number(row.lastInsertRowid);
    budget()?.hold(id,tokens,units,model);
    return id;
  }
  settle(id:number,sent:number,received:number,units:number) {
    const result=this.db.prepare('UPDATE billing SET sent=?,received=?,units=? WHERE id=? AND sent IS NULL')
      .run(sent,received,units,id);
    if(result.changes)budget()?.settle(id,sent,received,units);
  }
  context(thread:string,date=today()) {
    return this.db.prepare('SELECT question,answer FROM chats WHERE thread=? AND meta IS NOT NULL AND replay=1 AND (replayUntil IS NULL OR replayUntil>=?) ORDER BY id DESC LIMIT 6')
      .all(thread,day(date)).reverse();
  }
  history() {
    return this.db.prepare('SELECT id,thread,question,answer,meta,trace_id FROM chats ORDER BY id').all();
  }
  priorResearch(thread:string,requestId:string){
    return this.db.prepare("SELECT question,answer FROM chats WHERE thread=? AND json_extract(meta,'$.research.requestId')=? LIMIT 1").get(thread,requestId);
  }
  recordTeam(thread:string,question:string,answer:string,meta:string){
    this.db.prepare('INSERT INTO chats(thread,question,answer,meta,replay,trace_id) VALUES(?,?,?,?,0,?)').run(thread,question,answer,meta,traceId());
  }
  record(thread:string, question:string, answer:string,meta:string|null=null,decision?:CityDecision) {
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const row=this.db.prepare('INSERT INTO chats(thread,question,answer,meta,trace_id) VALUES(?,?,?,?,?)').run(thread,question,answer,meta,traceId());
      const source=Number(row.lastInsertRowid);
      const personal=excluded(question)||this.memories.suggest(source,question,today(),decision);
      if(typeof personal==='string'&&(meta===null||decision!==undefined)){
        answer=personal;
        this.db.prepare('UPDATE chats SET answer=? WHERE id=?').run(answer,source);
      }
      if(meta)this.db.prepare(`UPDATE chats SET replayUntil=(
        SELECT min(expires) FROM preferences WHERE expires>=? AND version IN
        (SELECT max(version) FROM preferences GROUP BY name)) WHERE id=?`).run(today(),source);
      if(personal||meta?.includes('read_journal')||meta?.includes('"usedMemory":true')||meta?.includes('"sharedNames":true'))
        this.db.prepare('UPDATE chats SET replay=0 WHERE id=?').run(source);
      this.db.exec('COMMIT');
      return answer;
    }catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  removeThread(thread:string) {
    this.db.prepare('DELETE FROM chats WHERE thread=?').run(thread);
  }
  close() { this.db.close(); }

  add(title: string, due: string) {
    if (!title?.trim()) throw Error('请输入目标');
    return Number(this.db.prepare('INSERT INTO goals(title,due) VALUES(?,?)').run(title.trim(),day(due)).lastInsertRowid);
  }
  // A repeated Save after a lost HTTP response must not duplicate an open goal.
  addFromForm(title:string,due:string) {
    const name=title.trim();
    if(!name) throw Error('请输入目标');
    const result=this.db.prepare(`INSERT INTO goals(title,due)
      SELECT ?,? WHERE NOT EXISTS(
        SELECT 1 FROM goals WHERE title=? AND due=? AND done=0
      )`).run(name,day(due),name,due);
    return result.changes===1;
  }
  // This projection is local only. The model tool still receives snapshot().
  workspace(){
    const items=this.db.prepare(`SELECT g.id,title,due,done,EXISTS(SELECT 1 FROM important_goals f WHERE f.goal=g.id) important,coalesce(step,'') step
      FROM goals g LEFT JOIN goal_steps s ON g.id=s.goal ORDER BY done,due,g.id`).all();
    const notes=this.db.prepare(`SELECT goal,body,datetime(created,'+8 hours') stamp FROM notes ORDER BY id DESC`).all();
    return {items,notes};
  }
  revise(id:number,title:string,due:string){
    if(!title.trim())throw Error('请填写目标名称');
    const result=this.db.prepare(`UPDATE goals SET title=?,due=? WHERE id=? AND done=0
      AND NOT EXISTS(SELECT 1 FROM goals WHERE title=? AND due=? AND done=0 AND id<>?)`)
      .run(title.trim(),day(due),id,title.trim(),due,id);
    if(!result.changes) throw Error('请检查目标是否已完成，或已有同名、同截止日的目标');
  }
  reopen(id:number){
    const result=this.db.prepare(`UPDATE goals AS g SET done=0 WHERE g.id=? AND g.done=1
      AND NOT EXISTS(SELECT 1 FROM goals a WHERE a.done=0 AND a.title=g.title AND a.due=g.due)`).run(id);
    if(!result.changes)throw Error('请检查是否已有相同的进行中目标');
  }
  setStep(id:number,step:string){
    if(typeof step!=='string'||step.length>500)throw Error('请将下一步控制在 500 字以内');
    const result=this.db.prepare(`INSERT INTO goal_steps(goal,step)
      SELECT id,? FROM goals WHERE id=? AND done=0
      ON CONFLICT(goal) DO UPDATE SET step=excluded.step`).run(step.trim(),id);
    if(!result.changes)throw Error('没有这个进行中的目标');
  }
  update(id: number, note?: string) {
    if (!this.db.prepare('SELECT id FROM goals WHERE id=? AND done=0').get(id)) throw Error('没有这个进行中的目标');
    if (note === undefined) {
      this.db.exec('BEGIN IMMEDIATE');
      try{
        this.plans.canFinish(id);
        this.db.prepare('UPDATE goals SET done=1 WHERE id=?').run(id);
        this.skills.learn(id);
        this.db.exec('COMMIT');
      }catch(e){this.db.exec('ROLLBACK');throw e;}
    }
    else {
      if (!note.trim()) throw Error('进度不能为空');
      this.db.prepare('INSERT INTO notes(goal,body) VALUES(?,?)').run(id,note);
    }
  }
  remember(name: string, value: string) {
    if(!name?.trim() || !value?.trim()) throw Error('请提供偏好名称和值');
    this.memories.save({name,value,kind:'偏好'},null);
  }
  forget(name: string) {
    this.memories.forget(name.trim());
  }
  private previousQuestion(thread:string){
    const row=this.db.prepare('SELECT question FROM chats WHERE thread=? ORDER BY id DESC LIMIT 1').get(thread);
    return String(row?.question??'');
  }
  // Only resolve the topic from the previous turn. Never reuse an old answer as a fact.
  answerFor(thread:string,question:string,date=today()){
    if(excluded(question))return null;
    if(/^(?:回顾|查历史|复盘)\s+/.test(question)||/之前.*(?:遇到过|出现过|做过|踩过|卡住|技术问题)/.test(question))
      return this.manager.episodes(question);
    if(/^查记忆\s+/.test(question)){
      const hits=this.manager.facts(thread,question,date);
      return hits.map(h=>h.name+' · '+h.value+' ['+h.routes.join('、')+']').join('\n')||'没有匹配的有效记忆。';
    }
    const direct=this.personalAnswer(question,date)??this.manager.timeline(thread,question,date);
    if(direct!==null)return direct;
    const q=question.replace(/[，,。？?！!、\s]/g,'').replace(/[呢啊呀吧]+$/,'');
    const previous=this.previousQuestion(thread);
    const follows=!excluded(previous)&&/毕业|哪届|哪一届|几届/.test(previous)&&/^(?:那|如果|那如果|我|我要是|我如果|要是)*(?:提前|推迟|延后|延期)/.test(q);
    if(!follows&&!/毕业/.test(q))return null;
    if(/别人|朋友|同学|他|她|申请|政策|条件|要求|怎么|如何|建议|规划|计划|影响|学校|能否|能不能|为什么|手续|学分|论文|工作|实习|20\d\d/.test(q))return null;
    const shift=q.match(/(提前|推迟|延后|延期)(?:毕业)?(半年|一个学期|一学期|一年|两年|[12]年)?/);
    if(!shift||(!/哪年|哪一年|哪一届|哪届|几年|几届|什么时候|何时/.test(q)&&!follows))return null;
    if(!shift[2]&&/\d|学期|个月|[一二三四五六七八九十两]年/.test(q.replace(/哪一年/g,'')))return null;
    const cohort=this.memories.active(day(date)).find(f=>f.name==='毕业届别');
    const year=cohort?.value.match(/^(20\d{2})届$/)?.[1];
    if(!year)return '本地还没有有效的毕业届别。你原计划哪一年毕业？';
    const sign=shift[1]==='提前'?-1:1;
    const start='你是 '+year+' 届。';
    const term='按 '+year+' 年 6 月毕业估算，'+shift[1]+'一个学期大约是 '+(sign<0?Number(year)-1:Number(year))+' 年 12 月。具体日期以学校安排为准。';
    if(shift[2]&&/半年|学期/.test(shift[2]))return start+term;
    const years=/两年|2年/.test(shift[2]??'')?2:1;
    const result='如果'+shift[1]+(years===1?'一年':'两年')+'，预计在 '+(Number(year)+sign*years)+' 年毕业。';
    return start+result+(shift[2]?'':'\n'+term);
  }
  sharedFacts(thread:string,question:string,share:boolean,date=today()){
    return this.builder.build(thread,question,date,share).facts;
  }
  personalAnswer(question:string,date=today()){
    const q=question.replace(/[，,。？?！!、\s]/g,'').replace(/^(请问|你知道|你还记得)/,'').replace(/(吗|呢)$/,'');
    const broad=/^(我是谁)?(我的信息有哪些|我的个人信息有哪些|我的个人信息|我的资料|我的信息|你记得我什么|你对我了解多少|你知道我哪些信息|你知道我的哪些信息|你记住了什么|你记得我的哪些信息|你了解我哪些信息|你对我的了解)$/.test(q)||q==='我是谁';
    const graduation=/^我(?:是)?(?:哪一届|哪届|几届|哪年|哪一年|哪一年的)(?:的)?(?:毕业生|毕业|毕业的)?$/.test(q);
    const specific=q.match(/^我的(实习开始时间|实习时长|求职方向|求职城市|毕业届别|研究方向|性别|编程语言|饮品偏好|长期目标|回复风格)(?:是什么|是哪里|是啥|有哪些|是哪个|是哪一年|是哪一届)?$/);
    const name=graduation?'毕业届别':specific?.[1];
    if(!broad&&!name)return null;
    const facts=this.memories.active(day(date)).filter(f=>!name||f.name===name);
    const nickname=this.identity().nickname;
    const lines=broad&&nickname?['称呼 · '+nickname]:[];
    for(const f of facts)lines.push(f.name+' · '+f.value);
    if(!facts.length)lines.push('本地没有有效的'+(name??'个人记忆')+'，可在「记忆」中查看待处理或已过期的记录。');
    return lines.join('\n');
  }
  recall(question:string,date=today()){
    return this.manager.facts('',question,day(date)).map(({name,value})=>({name,value}));
  }
  snapshot(date = today()) {
    const goals = this.db.prepare(`SELECT id,title,due,
      (SELECT body FROM notes WHERE goal=g.id ORDER BY id DESC LIMIT 1) AS latest
      FROM goals g WHERE done=0 ORDER BY due,id`).all();
    const prefs = this.memories.active(day(date)).map(({name,value})=>({name,value}));
    return {date:day(date),goals,prefs};
  }
  // A local notification is claimed once per goal and Shanghai calendar day.
  check(date = today()) {
    const rows = this.db.prepare(`INSERT OR IGNORE INTO notifications(goal,date)
      SELECT id,? FROM goals WHERE done=0 AND due<=date(?, '+1 day') RETURNING goal`).all(day(date),date);
    return this.snapshot(date).goals.filter(g=>rows.some(r=>r.goal===g.id));
  }
}
