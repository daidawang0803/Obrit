import type {DatabaseSync} from 'node:sqlite';
import {lstatSync,readFileSync,readdirSync,realpathSync} from 'node:fs';
import {join,relative,isAbsolute} from 'node:path';
import {digest,text,Plans} from './plans.js';

export function summary(bytes:Uint8Array){
  if(bytes.length>1048576)throw Error('请使用不超过 1 MiB 的 run.json');
  let data;
  try{data=JSON.parse(new TextDecoder().decode(bytes));}catch{throw Error('请检查 run.json 格式');}
  const project=text(data?.project_id,150),run=text(data?.run_id,150);
  const metrics=Object.entries(data?.metrics??{}).filter(([key,v])=>
    /^[\w.:-]{1,70}$/.test(key)&&['number','string'].includes(typeof v)&&String(v).trim()&&Number.isFinite(Number(v)))
    .slice(0,30).map(([key,v])=>({key,value:Number(v)}));
  if(!metrics.length)throw Error('请提供含数值指标的实验清单');
  const primary=metrics.find(m=>m.key==='macro_f1')??metrics[0];
  const fields=[data.dataset_snapshot_id,data.split_fingerprint?.digest,data.eval_protocol_version,data.task];
  return {project,run,metrics,primary,protocol:fields.every(x=>typeof x==='string'&&x.trim())?digest(JSON.stringify(fields)):null};
}

export class Research{
  constructor(private db:DatabaseSync,private plans:Plans){
    db.exec(`CREATE TABLE IF NOT EXISTS runs(
      seq INTEGER PRIMARY KEY, project TEXT,run TEXT, hash TEXT REFERENCES artifacts(hash), info TEXT,
      created TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(project,run))`);
  }
  ingest(bytes:Uint8Array){
    const info=summary(bytes);
    const hash=digest(bytes);
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const prev=this.db.prepare('SELECT hash FROM runs WHERE project=? AND run=?').get(info.project,info.run);
      if(prev&&prev.hash!==hash)throw Error('请检查运行编号，同一项目已有不同内容的同名实验');
      if(!prev){
        this.db.prepare('INSERT OR IGNORE INTO artifacts VALUES(?,?)').run(hash,bytes);
        this.db.prepare('INSERT INTO runs(project,run,hash,info) VALUES(?,?,?,?)')
          .run(info.project,info.run,hash,JSON.stringify(info));
      }
      this.db.exec('COMMIT');
      return !prev;
    }catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  all(){
    return this.db.prepare("SELECT hash,info,datetime(created,'+8 hours') stamp FROM runs ORDER BY seq DESC").all()
      .map(r=>({...JSON.parse(String(r.info)) as ReturnType<typeof summary>,hash:String(r.hash),stamp:String(r.stamp)}));
  }
  read(hash:string){
    const row=this.db.prepare('SELECT body,run FROM runs JOIN artifacts USING(hash) WHERE hash=?').get(hash);
    if(!row||!(row.body instanceof Uint8Array)||digest(row.body)!==hash)throw Error('请检查实验快照完整性');
    return {body:Buffer.from(row.body),run:String(row.run)};
  }
  link(id:number,hash:string){
    const item=this.read(hash);
    return this.plans.attach(id,item.run+'.json',item.body,'RunReview');
  }
  // Folder is chosen at process startup, never a browser-supplied path.
  sync(root:string){
    const folder=realpathSync(root);
    let added=0,skipped=0;
    for(const item of readdirSync(folder,{withFileTypes:true})){
      if(!item.isDirectory()||item.isSymbolicLink())continue;
      try{
        const file=join(folder,item.name,'run.json');
        const st=lstatSync(file);
        const sub=relative(folder,realpathSync(file));
        if(!st.isFile()||st.isSymbolicLink()||st.size>1048576||sub.startsWith('..')||isAbsolute(sub)){skipped++;continue;}
        if(this.ingest(readFileSync(file)))added++;
      }catch{skipped++;}
    }
    return {added,skipped};
  }
}
