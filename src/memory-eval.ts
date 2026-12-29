import {extract,rank} from './memory.js';
import {Journal} from './store.js';
import assert from 'node:assert/strict';

const extraction:[string,string][]=[
 ['我的求职城市是苏州','求职城市=苏州'],
 ['我希望在上海找实习','求职城市=上海'],
 ['我的研究方向是流量分类','研究方向=流量分类'],
 ['我是2028届毕业生','毕业届别=2028届'],
 ['我主要用 Python 编程','编程语言=Python'],
 ['我的长期目标是完成毕业论文','长期目标=完成毕业论文'],
 ['我的实习方向是智能体开发','求职方向=智能体开发'],
 ['我曾经参加建模比赛','经历 · 参加建模比赛=参加建模比赛'],
 ['我喜欢喝茶','饮品偏好=茶'],
 ['以后请回复简短一些','回复风格=简短一些'],
 ['我的研究方向是什么',''],['我朋友想在苏州实习',''],['不要记住，我喜欢喝茶',''],
 ['假设我的研究方向是图像处理',''],['我的实习方向是前端吗？',''],['我喜欢喝茶，密码是示例',''],
 ['帮我看看代码',''],['我可能想在上海找工作','']
];
const facts=extraction.slice(0,10).flatMap(([q])=>extract(q));
const retrieval:[string,string][]=[
 ['我准备在哪个城市实习？','求职城市'],['我的科研课题是什么','研究方向'],
 ['我哪届毕业？','毕业届别'],['我一般用什么写代码','编程语言'],
 ['我的经历有哪些','经历 · 参加建模比赛'],['我适合什么岗位','求职方向'],
 ['我喜欢喝什么','饮品偏好'],['我希望你怎么回答？','回复风格'],
 ['我的长远计划','长期目标'],['推荐今天的电影',''],['明天气温','']
];
let errors=0;
for(const [title,rows,predict] of [
 ['提取',extraction,(q:string)=>extract(q).map(f=>f.name+'='+f.value).join(',')],
 ['检索首条',retrieval,(q:string)=>rank(q,facts)[0]?.name??'']
] as const){
 let hit=0;
 for(const [q,want] of rows){
   const got=predict(q);
   if(got===want)hit++;else{console.log({q,want,got});errors++;}
 }
 console.log(title,hit+'/'+rows.length);
}
const db=new Journal();
try{
 db.remember('求职城市','杭州');
 db.memories.save({name:'求职城市',value:'上海',kind:'偏好'},'2027-01-15');
 assert.equal(db.recall('求职城市','2027-01-15')[0].value,'上海');
 assert.equal(db.recall('求职城市','2027-01-16').length,0);
 db.forget('求职城市');
 assert.equal(db.memories.local('2027-01-16').versions.length,0);
 console.log('更新、到期、删除 3/3');
}finally{db.close();}
if(errors)process.exitCode=1;
