import {DatabaseSync} from 'node:sqlite';
import type {Fact} from './memory.js';

const intents:[RegExp,string[]][]=[
  [/实习计划|实习安排|实习机会|实习条件|求职计划|求职规划/,['求职方向','求职城市','毕业届别','实习开始时间','实习时长']],
  [/校招|春招|秋招/,['毕业届别','求职方向']],
  [/求职|招聘|简历|面试|岗位|找实习/,['求职方向']],
  [/投递|找工作|投简历|哪些公司/,['求职方向','求职城市','毕业届别']],
  [/论文|科研|课题|研究方向|实验|研究领域/,['研究方向']],
  [/毕业|哪届|几届|届别|哪一届/,['毕业届别']],
  [/地点|城市|哪里实习|哪里工作|在哪.*(?:工作|实习)/,['求职城市']],
  [/实习方向|就业方向|职业方向|做什么岗位/,['求职方向']],
  [/到岗|入职|什么时候.*实习|几月.*实习|开始实习/,['实习开始时间']],
  [/连续实习|实习多久|实习.*(?:时长|几个月|多长)/,['实习时长']],
  [/编程|写代码|写程序|开发语言/,['编程语言']],
  [/喝什么|饮品|饮料|喜欢喝/,['饮品偏好']],
  [/回复风格|答复习惯|怎么回复|回答风格|回复习惯/,['回复风格']],
  [/长期目标|长远计划/,['长期目标']],
  [/性别|男生|女生/,['性别']]
];
export function topics(q:string){
  const ordered=intents.filter(([re])=>re.test(q)).map(([,keys])=>keys).sort((a,b)=>a.length-b.length);
  return [...new Set(ordered.flat())];
}
const concepts:[RegExp,string][]=[
  [/投递|岗位|求职|招聘|简历|面试|校招|秋招|春招|找工作|实习/,'career'],
  [/实验|论文|科研|研究|课题|基线|复现/,'research'],
  [/开发|代码|编程|程序|调试|修复/,'software'],
  [/验收|回归|测试|验证/,'test'],
  [/复盘|回顾|总结/,'review'],
  [/智能体|agent/i,'agent'],
  [/阻塞|暂停|卡住|困难|问题|报错|失败/,'issue']
];
function terms(text:string){
  const out:string[]=[];
  for(const part of text.normalize('NFKC').toLowerCase().match(/[a-z0-9]+|[\p{Script=Han}]+/gu)??[]){
    if(/^[a-z0-9]/.test(part)){if(part.length>=2)out.push(part);continue;}
    for(let i=0;i<part.length-1;i++){
      const word=part.slice(i,i+2);
      if(!/我的|我是|帮我|这个|什么|怎么|哪些|如何|可以|一下|之前|最近|现在|想要|今天|没有|用户|目前|一个|情况|需要/.test(word))out.push(word);
    }
  }
  return [...new Set(out)].slice(0,256);
}
export type Entry={id:string;text:string;field?:string};
export type Hit=Entry & {score:number;routes:string[]};

// Binary TF, smoothed IDF, plus shared concepts. Short-lived sparse vectors, no model calls.
function vector(text:string,df:Map<string,number>,size:number){
  const v=new Map<string,number>();
  for(const word of terms(text))v.set(word,1+Math.log((size+1)/(1+(df.get(word)??0))));
  for(const [re,key] of concepts)if(re.test(text))v.set('@'+key,3);
  const norm=Math.hypot(...v.values())||1;
  for(const [k,n] of v)v.set(k,n/norm);
  return v;
}
export function hybrid(query:string,entries:Entry[],fields=topics(query),dense:string[]=[]):Hit[]{
  if(!entries.length||!query.trim())return [];
  const db=new DatabaseSync(':memory:');
  try{
    db.exec('CREATE VIRTUAL TABLE idx USING fts5(tokens)');
    const add=db.prepare('INSERT INTO idx(rowid,tokens) VALUES(?,?)');
    const df=new Map<string,number>();
    entries.forEach((row,i)=>{
      const words=terms(row.text);
      add.run(i+1,words.join(' '));
      for(const word of words)df.set(word,(df.get(word)??0)+1);
    });
    const queryTerms=terms(query).slice(0,64);
    const lexical=queryTerms.length?db.prepare('SELECT rowid FROM idx WHERE idx MATCH ? ORDER BY rank,rowid LIMIT 40')
      .all(queryTerms.map(w=>'"'+w+'"').join(' OR ')).map(r=>Number(r.rowid)-1):[];
    const queryVector=vector(query,df,entries.length);
    const similar=entries.map((row,i)=>{
      const v=vector(row.text,df,entries.length);
      let cosine=0;
      for(const [k,n] of queryVector)cosine+=n*(v.get(k)??0);
      return {i,cosine};
    }).filter(x=>x.cosine>=0.08).sort((a,b)=>b.cosine-a.cosine).slice(0,40);
    const structured=fields.map(k=>entries.findIndex(row=>row.field===k)).filter(i=>i>=0);
    const hits=new Map<number,Hit>();
    function merge(indices:number[],route:string,weight:number){
      indices.forEach((i,pos)=>{
        const h=hits.get(i)??{...entries[i],score:0,routes:[]};
        h.score+=weight/(60+pos+1);
        h.routes.push(route);hits.set(i,h);
      });
    }
    merge(structured,'字段',3);
    merge(lexical,'全文',1);
    merge(similar.map(x=>x.i),'向量',1);
    merge(dense.map(id=>entries.findIndex(row=>row.id===id)).filter(i=>i>=0),'千问',1.5);
    return [...hits.values()].sort((a,b)=>b.score-a.score);
  }finally{db.close();}
}

export function retrieveFacts(query:string,facts:Fact[],fields=topics(query),dense:string[]=[]){
  const exact=facts.filter(f=>query.includes(f.name)).map(f=>f.name);
  const requested=[...new Set([...exact,...fields])];
  const rows=facts.map(f=>({id:f.name,field:f.name,text:f.name+' '+f.value}));
  const pool=hybrid(query,rows,requested,dense);
  // Explicit slots outrank incidental matches (e.g. a hiring location vs a role).
  // If the requested field is absent, don't substitute a different fact.
  const candidates=pool.filter(h=>{
    if(requested.length)return requested.includes(h.id);
    const f=facts.find(x=>x.name===h.id)!;
    if(f.name==='性别')return false;
    if(h.routes.includes('千问')&&(!requested.length||h.routes.includes('全文')))return true;
    return (f.value.length>=2&&query.toLowerCase().includes(f.value.toLowerCase()))||
      (h.routes.includes('全文')&&h.routes.includes('向量')&&(!requested.length||f.name.startsWith('经历 · ')));
  });
  const reranked=candidates.map(h=>{
    const slot=requested.indexOf(h.id),semantic=dense.indexOf(h.id);
    const bonus=(exact.includes(h.id)?3:0)+(slot>=0?2/(1+slot):0)+(semantic>=0?0.5/(1+semantic):0);
    return {...h,score:h.score+bonus};
  }).sort((a,b)=>b.score-a.score);
  return reranked.slice(0,requested.length?5:1).map(h=>{
    const f=facts.find(x=>x.name===h.id)!;
    return {name:f.name,value:f.value,routes:h.routes};
  });
}
