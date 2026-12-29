import type { DatabaseSync } from 'node:sqlite';

const modes=['智能','谨慎','手动'];
const command=/^(?:请)?(?:帮我)?记住[：:\s，,]*/;
const uncertain=/假如|假设|比如|举例|可能|暂时|如果|也许|不确定|还没|考虑一下|或许|假装|示例|[?？“”「」"<>]|他说|她说|朋友说|同学说/;
function lowRisk(f:Fact){
  switch(f.name){
    case '实习开始时间':return /^20\d\d年(?:[1-9]|1[0-2])月$/.test(f.value);
    case '实习时长':return /^(?:至少)?(?:[1-9]|1\d|2[0-4])个月$/.test(f.value);
    case '性别':return /^(男|女)$/.test(f.value);
    case '长期目标':return /^(完成|通过|考取|找到|拿到|学习|掌握|准备|提交)[\p{L}\d ]{2,40}$/u.test(f.value);
    case '毕业届别':return /^20\d\d届$/.test(f.value);
    case '求职城市':return f.value.split(/[、和]/).every(city=>/^(上海|杭州|苏州|北京|广州|深圳|南京|成都|武汉|西安|合肥|重庆|宁波|无锡|天津|厦门|长沙|青岛)市?$/.test(city.trim()));
    case '求职方向':return /^(?:(?:AI|大模型)?\s*(?:Agent|智能体|大模型应用|前端|后端|全栈|软件|算法|Java|Python)\s*(?:开发|开发岗|开发工程师|工程师|岗)?)$/i.test(f.value);
    case '研究方向':return /^(加密流量分类|网络流量分类|流量分类|图像处理|机器学习|自然语言处理|计算机视觉|深度学习|大语言模型|多智能体|智能体)$/i.test(f.value);
    case '编程语言':return /^(Python|Java|TypeScript|JavaScript|C\+\+|C#|Go|Rust|C)$/i.test(f.value);
    case '饮品偏好':return /^(茶|咖啡|奶茶|绿茶|红茶|牛奶|水|美式咖啡)$/.test(f.value);
    case '回复风格':return /^(简洁|简短|详细|直接)(一些|一点)?$/.test(f.value);
    default:return false;
  }
}

export const kinds=['个人信息','偏好','经历','长期目标'];
export type Fact={name:string;value:string;kind:string};
type Rule=[string,string,RegExp,RegExp];
// Only explicit first-person statements. No model output or tool data is mined.
const rules:Rule[]=[
 ['实习开始时间','个人信息',/^(?:我)?(?:从|预计|可以从)?(20\d\d年\d{1,2}月)(?:份)?(?:开始)?(?:可以|能)?(?:开始)?(?:实习|到岗|入职)$/, /入职|开始实习|到岗/],
 ['实习时长','个人信息',/^(?:我)?(?:可以|能)?(?:连续)?(?:实习)?((?:至少)?\d{1,2}个月)(?:实习)?$/, /实习多久|实习时长/],
 ['求职城市','偏好',/^(?:我的?)?(?:实习|求职|工作)(?:城市|地点)(?:偏好)?(?:改为|改成|是|在|为|优先|[:：])(.+)$/, /地点|城市|哪里实习|在哪.*工作|哪.*找工作/],
 ['求职方向','长期目标',/^我的?(?:实习|求职|就业)方向(?:改为|改成|是|为|[:：])(.+)$/, /实习方向|求职方向|就业|岗位/],
 ['求职方向','长期目标',/^(?:我)?想找(.{2,30}?)实习$/, /求职方向/],
 ['研究方向','个人信息',/^我的?(?:科研|研究)方向(?:改为|改成|是|为|[:：])(.+)$/, /论文|科研|研究|课题/],
 ['性别','个人信息',/^(?:我是|我的性别是|性别是)(男|女)(?:生|的|性)?$/, /性别|男生|女生/],
 ['毕业届别','个人信息',/^我是(\d{4}届)(?:的|毕业生|的毕业生)?$/, /毕业|哪一届|哪届/],
 ['编程语言','偏好',/^我(?:平时|现在|主要|通常|更喜欢|喜欢|习惯)?用(.{1,32}?)(?:编程|写代码|开发程序)$/, /编程|写代码|开发语言/],
 ['回复风格','偏好',/^(?:我希望你|以后请你|以后请|以后你|请你以后)(?:回答|回复)(?:时)?(.+)$/, /回答|回复|风格/],
 ['饮品偏好','偏好',/^我(?:平时|最|比较|更)?喜欢喝(.+)$/, /喝什么|饮品|饮料/],
 ['经历','经历',/^我(?:曾经|以前)(.+)$/, /经历|曾经|之前做过/],
 ['长期目标','长期目标',/^我的长期目标(?:改为|改成|是|为|[:：])(.+)$/, /长期目标|长远计划/]
];
export function extract(question:string):Fact[]{
  if(/不想记|不要保存|别保存|不用记|不要记|(?<!性|届)别记|不必记|忘掉|忘记|假如|假设|举例|比如|密码|密钥|验证码|身份证|银行卡|token|api.?key|sk-|https?:|@|\d{11}/i.test(question))return [];
  const facts=new Map<string,Fact>();
  question=question.trim().replace(command,'');
  for(const part of question.split(/[，,。；;\n！!]/)){
    const text=part.trim().replace(/^(?:请)?(?:帮我)?记住[：:\s]*/,'');
    if(!text||/[?？吗]|是否|哪里|什么|哪座|哪儿|哪一|哪几|哪个|怎么|多少|可能|暂时|不再|不要|如果|打算改|[<>{}]/.test(text))continue;
    if(!/实习|到岗|入职/.test(question)&&/个月$/.test(text))continue;
    const city=text.match(/^我(?:现在|以后)?(?:优先考虑|优先去|想去|希望去|想在|希望在)(.{1,30}?)(?:找实习|实习|找工作|工作)$/);
    if(city&&city[1].trim()){facts.set('求职城市',{name:'求职城市',kind:'偏好',value:city[1].trim()});continue;}
    for(const [name,kind,re] of rules){
      const value=text.match(re)?.[1]?.trim();
      if(!value||value.length>100)continue;
      const key=kind==='经历'?'经历 · '+value.slice(0,18):name;
      facts.set(key,{name:key,kind,value});break;
    }
  }
  return [...facts.values()].slice(0,5);
}

export function rank(question:string,facts:Fact[],max=5){
  const q=question.toLowerCase();
  return facts.map(f=>{
    const related=rules.find(([key])=>f.name===key||f.name.startsWith(key+' · '));
    const score=(q.includes(f.name.toLowerCase())?10:0)+(related?.[3].test(q)?5:0)+
      (f.value.length>=2&&q.includes(f.value.toLowerCase())?3:0)+(q.includes(f.kind)?1:0);
    return {f,score};
  }).filter(r=>r.score>0).sort((a,b)=>b.score-a.score).slice(0,max).map(r=>r.f);
}

const important=new Set(['实习开始时间','实习时长','求职城市','求职方向','研究方向','长期目标','毕业届别']);
function expiry(f:Fact,date:string){
  if(f.name==='毕业届别'&&/^20\d\d届$/.test(f.value))return f.value.slice(0,4)+'-06-30';
  const days=important.has(f.name)?180:365;
  return new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10);
}
function explicit(question:string,f:Fact){
  if(!lowRisk(f)||uncertain.test(question)||/(?<!性|届)别记|不要|忘记|不用记|不必记|不想记|不想去|不是|不在|不考虑|不做|朋友|同学|别人|例如|示范|测试用例|密码|密钥|验证码|身份证|银行卡|token|api.?key|sk-|https?:|@|\d{11}/i.test(question))return false;
  const parts=question.trim().replace(command,'').split(/[，,。；;\n！!]/).map(s=>s.trim()).filter(Boolean);
  if(!command.test(question.trim())&&!/^(我|以后请|请你以后)/.test(parts[0]??''))return false;
  const matches=parts.flatMap(p=>extract(f.name==='实习时长'&&!p.includes('实习')?p+'实习':p)).filter(x=>x.name===f.name);
  if(matches.length)return matches.length===1&&matches[0].value===f.value;
  // A model suggestion must also match a literal value in a job-related statement.
  return ['求职城市','求职方向'].includes(f.name)&&question.includes(f.value)&&/求职|实习|找工作/.test(question)&&
    !/不|排除|以外|除外|示例|[“”「」"]/.test(question);
}

function cities(value:string){
  return [...new Set(value.split(/[、和]/).map(c=>c.trim().replace(/市$/,'')))];
}

export type CityDecision='merge'|'keep'|'ask';
export function cityStatement(question:string){
  const text=question.trim().replace(command,'').replace(/[。！!]$/,'');
  const match=text.match(/^我(?:现在|最近|以后)?(?:优先考虑|优先去|想去|希望去|想在|希望在)(.{2,30}?)(?:找实习|实习|找工作|工作)$/);
  const exploring=text.match(/^我(?:最近|这几天)?(?:在看|在关注|想看看|在了解)(.{2,30}?)的(?:实习|工作|校招)(?:岗位|机会)?$/);
  const value=match?.[1]??exploring?.[1];
  if(!value||!lowRisk({name:'求职城市',kind:'偏好',value}))return;
  return {value:cities(value),exploring:!!exploring};
}
function alreadyCovered(question:string,current:string){
  const intent=cityStatement(question);
  return !!intent&&intent.value.every(c=>cities(current).includes(c));
}

// Narrow grammar for short follow-ups. Bare city names need local topic evidence.
export function cityEdit(question:string){
  const q=question.trim().replace(command,'').replace(/[。！!]$/,'');
  const prefix=q.match(/^(?:我的?)?(?:实习|求职|工作)(?:城市|地点)[，,：:]?/);
  const body=q.slice(prefix?.[0].length??0);
  const add=body.match(/^(?:我)?(.{2,30}?)也(?:可以考虑|可以|考虑|行)$/);
  const jobOnly=body.match(/^我(?:现在|以后)?只(?:想去|想在|考虑去|考虑在|考虑)(.{2,30}?)(?:找实习|实习|找工作|工作)$/);
  const only=jobOnly??body.match(/^(?:我)?(?:现在|以后)?只考虑(.{2,30}?)(?:[，,](.{2,30}?)(?:暂时)?不考虑了)?$/);
  const replace=prefix?body.match(/^(?:改为|改成)(.{2,30}?)$/):null;
  const temporary=only?null:body.match(/^(?:我)?暂时不考虑(.{2,30}?)(?:了)?$/)??body.match(/^(.{2,30}?)暂时不考虑了$/);
  const remove=only?null:temporary??body.match(/^(?:我)?(?:不再考虑|不考虑|去掉|移除)(.{2,30}?)(?:了)?$/)??body.match(/^(.{2,30}?)不考虑了$/);
  const value=add?.[1]??only?.[1]??replace?.[1]??remove?.[1];
  const valid=(s:string)=>lowRisk({name:'求职城市',kind:'偏好',value:s});
  if(!value||!valid(value))return;
  if(only?.[2]){
    const removed=only[2].replace(/市|、|和/g,'');
    const list=removed.match(/.{2}/g)??[];
    if(!list.length||list.join('')!==removed||list.some(c=>!valid(c)||cities(value).includes(c)))return;
  }
  return {add:!!add,temporary:!!temporary,remove:!!remove,scoped:!!prefix||!!jobOnly,value:cities(value)};
}

export class Memories{
  constructor(private db:DatabaseSync){
    db.exec('CREATE TABLE IF NOT EXISTS memory_settings(id INTEGER PRIMARY KEY CHECK(id=1),mode TEXT NOT NULL)');
    const columns=db.prepare('PRAGMA table_info(preferences)').all().map(c=>c.name);
    for(const [key,def] of Object.entries({attention:'INTEGER DEFAULT 0',undo:'TEXT',kind:"TEXT NOT NULL DEFAULT '偏好'",expires:'TEXT',source:'INTEGER REFERENCES chats(id) ON DELETE SET NULL'}))
      if(!columns.includes(key))db.exec('ALTER TABLE preferences ADD COLUMN '+key+' '+def);
    if(!db.prepare('PRAGMA table_info(chats)').all().some(c=>c.name==='replay'))
      db.exec('ALTER TABLE chats ADD COLUMN replay INTEGER NOT NULL DEFAULT 1');
    if(!db.prepare('PRAGMA table_info(chats)').all().some(c=>c.name==='replayUntil'))
      db.exec('ALTER TABLE chats ADD COLUMN replayUntil TEXT');
    if(!db.prepare('PRAGMA table_info(chats)').all().some(c=>c.name==='cityVersion'))
      db.exec('ALTER TABLE chats ADD COLUMN cityVersion INTEGER REFERENCES preferences(version) ON DELETE SET NULL');
    db.exec('CREATE TABLE IF NOT EXISTS suggestions(id INTEGER PRIMARY KEY AUTOINCREMENT,source INTEGER REFERENCES chats(id) ON DELETE CASCADE,name TEXT UNIQUE,kind TEXT,value TEXT)');
  }
  private autoSave(f:Fact,source:number,date:string,update:boolean){
    const until=expiry(f,date);
    const alert=important.has(f.name)||update;
    this.db.prepare('INSERT INTO preferences(name,value,kind,source,undo,expires,attention) VALUES(?,?,?,?,?,?,?)')
      .run(f.name,f.value,f.kind,source,crypto.randomUUID(),until,Number(alert));
    this.db.prepare('DELETE FROM suggestions WHERE name=?').run(f.name);
    if(update)this.clearReplay();
  }
  migrate(date:string){
    this.db.exec('CREATE TABLE IF NOT EXISTS memory_upgrades(id INTEGER PRIMARY KEY)');
    this.db.exec('BEGIN IMMEDIATE');
    try{
      if(this.db.prepare('INSERT OR IGNORE INTO memory_upgrades VALUES(1)').run().changes&&this.mode()==='智能'){
        const old=this.db.prepare('SELECT s.*,c.question FROM suggestions s JOIN chats c ON s.source=c.id WHERE NOT EXISTS(SELECT 1 FROM preferences p WHERE p.name=s.name)').all();
        for(const row of old){
          const f={name:String(row.name),kind:String(row.kind),value:String(row.value)};
          if(explicit(String(row.question),f)&&expiry(f,date)>=date)this.autoSave(f,Number(row.source),date,false);
        }
        for(const row of this.db.prepare('SELECT * FROM preferences WHERE undo IS NOT NULL AND expires IS NULL').all()){
          const f={name:String(row.name),kind:String(row.kind),value:String(row.value)};
          this.db.prepare('UPDATE preferences SET expires=? WHERE version=?').run(expiry(f,String(row.created).slice(0,10)),row.version);
        }
        // Existing unrelated conversations keep their original replay policy.
        this.db.exec('UPDATE chats SET replay=0 WHERE id IN (SELECT source FROM preferences WHERE undo IS NOT NULL)');
      }
      this.db.exec('COMMIT');
    }catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  acknowledge(versions:unknown){
    if(!Array.isArray(versions)||!versions.every(Number.isSafeInteger))throw Error('请刷新记忆');
    this.db.prepare('UPDATE preferences SET attention=0 WHERE version IN (SELECT value FROM json_each(?))').run(JSON.stringify(versions));
  }
  mode(){
    return String(this.db.prepare('SELECT mode FROM memory_settings WHERE id=1').get()?.mode??'智能');
  }
  setMode(mode:string){
    if(!modes.includes(mode))throw Error('请选择有效的记忆模式');
    this.db.prepare('INSERT OR REPLACE INTO memory_settings(id,mode) VALUES(1,?)').run(mode);
  }
  undo(token:string){
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const result=this.db.prepare(`DELETE FROM preferences WHERE undo=? AND version IN
        (SELECT max(version) FROM preferences GROUP BY name)`).run(token);
      if(!result.changes)throw Error('请刷新后核对，记忆已变更，无法撤销');
      this.clearReplay();
      this.db.exec('COMMIT');
    }catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  local(date:string){
    const versions=this.db.prepare("SELECT p.*,c.thread,datetime(p.created,'+8 hours') stamp FROM preferences p LEFT JOIN chats c ON p.source=c.id ORDER BY p.version DESC").all();
    const active=this.active(date);
    const smart=this.mode()==='智能';
    const candidates=this.db.prepare('SELECT s.*,c.thread,c.question FROM suggestions s JOIN chats c ON c.id=s.source ORDER BY s.id DESC').all()
      .flatMap(({question,...s})=>{
        const name=String(s.name),current=active.find(a=>a.name===name);
        // Suppress stale subset proposals from older clients without deleting user records.
        if(smart&&current&&name==='求职城市'&&alreadyCovered(String(question),current.value)&&cities(String(s.value)).every(c=>cities(current.value).includes(c)))return [];
        const fact={name,kind:String(s.kind),value:String(s.value)};
        const until=expiry(fact,date);
        const ask=smart&&important.has(name)&&lowRisk(fact)&&until>=date&&
          (explicit(String(question),fact)||(name==='求职城市'&&!!cityStatement(String(question))));
        return [{id:s.id,source:s.source,thread:s.thread,...fact,ask,until}];
      });
    const alerts=this.db.prepare('SELECT version FROM preferences WHERE attention=1 AND expires>=? AND version IN (SELECT max(version) FROM preferences GROUP BY name)').all(date).map(r=>r.version);
    return {versions,alerts,candidates,kinds,date,mode:this.mode(),modes};
  }
  active(date:string){
    // Choose the latest version first. An expired update never revives an older value.
    return this.db.prepare('SELECT name,value,kind FROM preferences WHERE version IN (SELECT max(version) FROM preferences GROUP BY name) AND (expires IS NULL OR expires>=?) ORDER BY version DESC').all(date) as Fact[];
  }
  coveredCity(question:string,date:string){
    if(this.mode()!=='智能'||!cityStatement(question))return false;
    const current=this.active(date).find(f=>f.name==='求职城市');
    return !!current&&alreadyCovered(question,current.value);
  }
  // A follow-up may only edit the version discussed in the immediately preceding turn.
  private markCity(source:number,date:string){
    this.db.prepare(`UPDATE chats SET cityVersion=(
      SELECT version FROM preferences WHERE version=(SELECT max(version) FROM preferences WHERE name='求职城市')
      AND (expires IS NULL OR expires>=?)) WHERE id=?`).run(date,source);
  }
  private applyCityEdit(source:number,question:string,date:string,edit:NonNullable<ReturnType<typeof cityEdit>>){
    if(this.mode()==='手动'&&!command.test(question.trim()))return '手动模式下未修改。需要保存时请以「记住」开头。';
    const old=this.db.prepare("SELECT version,value,source,expires FROM preferences WHERE name='求职城市' ORDER BY version DESC LIMIT 1").get();
    const current=old&&(!old.expires||String(old.expires)>=date)?String(old.value):'';
    if(!edit.scoped){
      const prior=this.db.prepare('SELECT id,cityVersion FROM chats WHERE thread=(SELECT thread FROM chats WHERE id=?) AND id<? ORDER BY id DESC LIMIT 1').get(source,source);
      if(!current||!prior||(prior.id!==old?.source&&prior.cityVersion!==old?.version))return '没有修改记忆。如果指求职地点，请在这句话前加上「求职城市」。';
    }
    if(edit.temporary)return '这次是临时调整，长期求职城市保持不变。';
    const previous=current?cities(current):[];
    if(edit.remove&&!current)return '目前没有可移除的求职城市。';
    const value=edit.remove?previous.filter(c=>!edit.value.includes(c)):
      edit.add?[...new Set([...previous,...edit.value])]:edit.value;
    if(!value.length)return '这会清空求职城市。已保留原值，你可以在「记忆」里删除这条偏好。';
    if(current&&value.length===previous.length&&previous.every(c=>value.includes(c))){
      this.markCity(source,date);
      if(!edit.add&&!edit.remove&&this.mode()==='智能')
        this.db.prepare("DELETE FROM suggestions WHERE name='求职城市'").run();
      return '求职城市没有变化，仍为'+current+'。';
    }
    const f={name:'求职城市',kind:'偏好',value:value.join('、')};
    if(this.mode()==='谨慎'||!lowRisk(f)){
      this.db.prepare('INSERT OR REPLACE INTO suggestions(source,name,kind,value) VALUES(?,?,?,?)').run(source,f.name,f.kind,f.value);
      return '已放入待确认列表，求职城市尚未更改。';
    }
    this.autoSave(f,source,date,!!old);
    return '求职城市已更新为'+f.value+'。';
  }
  suggest(source:number,question:string,date:string,decision?:CityDecision){
    if(/^我的求职城市(?:有哪些|是什么|是哪里)?[？?]?$/.test(question.trim()))this.markCity(source,date);
    const intent=cityStatement(question);
    if(intent&&this.mode()==='智能'){
      const current=this.active(date).find(f=>f.name==='求职城市');
      const city=intent.value.join('、');
      if(current&&alreadyCovered(question,current.value)){
        if(!intent.exploring)this.markCity(source,date);
        return city+'已经在你的求职城市里了。';
      }
      if(decision==='keep'||(!decision&&intent.exploring))return '先按你这次提到的'+city+'来看，求职偏好保持不变。';
      const value=[...new Set([...(current?cities(current.value):[]),...intent.value])].join('、');
      const f={name:'求职城市',kind:'偏好',value};
      if(decision==='ask'||!lowRisk(f)||value.length>100){
        if(value.length>100)return '城市列表太长，暂未修改。';
        this.db.prepare('INSERT OR REPLACE INTO suggestions(source,name,kind,value) VALUES(?,?,?,?)').run(source,f.name,f.kind,value);
        return '这次的求职意向还需要你确认。';
      }
      this.autoSave(f,source,date,!!this.db.prepare('SELECT 1 FROM preferences WHERE name=?').get(f.name));
      return current?'已把'+intent.value.filter(c=>!cities(current.value).includes(c)).join('、')+'加入求职城市。':'好的，先关注'+city+'的机会。';
    }
    const edit=cityEdit(question);
    if(edit)return this.applyCityEdit(source,question,date,edit);
    const facts=extract(question);
    if(!facts.length)return false;
    const mode=this.mode();
    if(mode==='手动'&&!command.test(question.trim()))return true;
    const active=this.active(date);

    for(const f of facts){
      const previous=this.db.prepare('SELECT 1 FROM preferences WHERE name=? LIMIT 1').get(f.name);
      const current=active.find(a=>a.name===f.name);
      if(current?.value===f.value)continue;
      if(mode==='智能'&&current&&f.name==='求职城市'&&lowRisk(f)&&!/(?:改为|改成|只考虑)/.test(question)
        &&cities(f.value).every(c=>cities(current.value).includes(c)))continue;
      if(mode==='智能'&&current&&f.name==='求职城市'&&explicit(question,f)&&
        question.split(/[，,。；;\n！!]/).some(p=>cityStatement(p))){
        const merged={...f,value:[...new Set([...cities(current.value),...cities(f.value)])].join('、')};
        if(lowRisk(merged)&&merged.value.length<=100){this.autoSave(merged,source,date,true);continue;}
      }
      const conflict=current&&important.has(f.name)&&!/(?:改为|改成)/.test(question.split(/[，,。；;\n！!]/).find(p=>p.includes(f.value))??'');
      if(!conflict&&mode!=='谨慎'&&explicit(question,f)&&expiry(f,date)>=date){
        this.autoSave(f,source,date,!!previous);
      }else{
        this.db.prepare('INSERT OR REPLACE INTO suggestions(source,name,kind,value) VALUES(?,?,?,?)')
          .run(source,f.name,f.kind,f.value);
      }
    }
    return facts.length>0;
  }
  propose(source:number,text:string,facts:Fact[],date:string){
    if(!this.db.prepare('SELECT id FROM chats WHERE id=? AND question=?').get(source,text))throw Error('请重新选择原消息');
    const active=this.active(date);
    let count=0;
    this.db.exec('BEGIN IMMEDIATE');
    try{
      for(const f of facts){
        if(active.some(a=>a.name===f.name&&(a.value===f.value||
          (this.mode()==='智能'&&f.name==='求职城市'&&alreadyCovered(text,a.value)))))continue;
        if(this.mode()==='智能'&&explicit(text,f)&&expiry(f,date)>=date&&!this.db.prepare('SELECT 1 FROM preferences WHERE name=?').get(f.name)){
          this.autoSave(f,source,date,false);
          count++;continue;
        }
        count+=Number(this.db.prepare('INSERT OR IGNORE INTO suggestions(source,name,kind,value) VALUES(?,?,?,?)')
          .run(source,f.name,f.kind,f.value).changes);
      }
      if(count)this.db.prepare('UPDATE chats SET replay=0 WHERE id=?').run(source);
      this.db.exec('COMMIT');
      return count;
    }catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  acceptNew(ids:unknown){
    if(!Array.isArray(ids)||!ids.length||ids.length>100||new Set(ids).size!==ids.length||
      ids.some(id=>!Number.isSafeInteger(id)||id<=0))throw Error('请选择 1 至 100 条新记忆');
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const insert=this.db.prepare(`INSERT INTO preferences(name,value,kind,source)
        SELECT s.name,s.value,s.kind,s.source FROM suggestions s WHERE s.id=?
        AND NOT EXISTS(SELECT 1 FROM preferences p WHERE p.name=s.name)`);
      for(const id of ids){
        if(!insert.run(id).changes)throw Error('请刷新后重新核对，候选已变更，本次未保存');
        this.dismiss(id);
      }
      this.db.exec('COMMIT');
    }catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  dismiss(id:number){
    this.db.prepare('DELETE FROM suggestions WHERE id=?').run(id);
  }
  save(f:Fact,expires:string|null,proposal?:number,expected?:number){
    const name=f.name.trim(),value=f.value.trim();
    if(!name||!value||!kinds.includes(f.kind))throw Error('请检查记忆名称、内容和分类');
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const prior=this.db.prepare('SELECT max(version) v FROM preferences WHERE name=?').get(name)!;
      if(expected!==undefined&&Number(prior.v)!==expected)throw Error('请刷新后重新核对最新记忆');
      const candidate=proposal===undefined?null:this.db.prepare('SELECT source FROM suggestions WHERE id=? AND name=?').get(proposal,name);
      if(proposal!==undefined&&!candidate)throw Error('请刷新后重新核对候选记忆');
      this.db.prepare('INSERT INTO preferences(name,value,kind,expires,source) VALUES(?,?,?,?,?)').run(name,value,f.kind,expires,candidate?.source??null);
      this.db.prepare('DELETE FROM suggestions WHERE name=?').run(name);
      if(prior.v!==null)this.clearReplay();
      // Never replay earlier turns past the earliest known expiration.
      if(expires)this.db.prepare('UPDATE chats SET replayUntil=? WHERE replay=1 AND (replayUntil IS NULL OR replayUntil>?)').run(expires,expires);
      this.db.exec('COMMIT');
    }catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  clearReplay(){
    this.db.exec('UPDATE chats SET replay=0 WHERE replay=1 AND meta IS NOT NULL');
  }
  forget(name:string){
    this.db.exec('BEGIN IMMEDIATE');
    try{
      this.db.prepare('DELETE FROM preferences WHERE name=?').run(name);
      this.db.prepare('DELETE FROM suggestions WHERE name=?').run(name);
      this.clearReplay();
      this.db.exec('COMMIT');
    }catch(e){this.db.exec('ROLLBACK');throw e;}
  }
}
