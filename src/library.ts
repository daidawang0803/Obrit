import type {DatabaseSync} from 'node:sqlite';
import {digest,text} from './plans.js';

export class Library{
  constructor(private db:DatabaseSync){
    db.exec('CREATE TABLE IF NOT EXISTS documents(hash TEXT PRIMARY KEY,name TEXT,body TEXT)');
  }
  add(name:string,bytes:Uint8Array){
    if(!/\.(txt|md)$/i.test(text(name,180))||bytes.length>262144)throw Error('请选择 256 KiB 以内的 Markdown 或文本文件');
    const body=new TextDecoder('utf8',{fatal:true}).decode(bytes);
    text(body,262144);
    const hash=digest(bytes);
    this.db.prepare('INSERT OR IGNORE INTO documents VALUES(?,?,?)').run(hash,name,body);
    return hash;
  }
  list(){
    return this.db.prepare('SELECT name,hash FROM documents ORDER BY rowid DESC').all();
  }
  remove(hash:string){
    this.db.prepare('DELETE FROM documents WHERE hash=?').run(hash);
  }
  search(query:string){
    const terms=[...new Set(text(query,120).toLowerCase().split(/\s+/))].slice(0,8);
    const found:string[]=[];
    for(const row of this.db.prepare('SELECT * FROM documents ORDER BY rowid DESC').iterate()){
      const lines=String(row.body).split(/\r?\n/);
      for(let i=0;i<lines.length;i++){
        const line=lines[i].toLowerCase();
        if(!terms.every(t=>line.includes(t)))continue;
        const start=Math.max(0,line.indexOf(terms[0])-80);
        found.push(String(row.name)+' · 第 '+(i+1)+' 行 ['+String(row.hash).slice(0,12)+']\n'+lines[i].slice(start,start+320));
        if(found.length===5)return found.join('\n\n');
      }
    }
    return found.join('\n\n')||'没有匹配的本地段落，请缩短关键词。';
  }
}
