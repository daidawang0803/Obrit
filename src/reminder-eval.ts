import {priority,quiet,defaults} from './reminders.js';
import assert from 'node:assert/strict';

// Independent expected badge decisions. One candidate per row and observation time.
const cases:[string,number,boolean,number,string,boolean,boolean][]=[
 ['今天到期',0,false,0,'09:00',false,true],
 ['明天到期',1,false,0,'12:00',false,true],
 ['重要且推迟过',1,true,2,'09:30',false,true],
 ['今天多次推迟',0,false,3,'18:00',false,true],
 ['已经逾期',-1,false,2,'09:30',false,true],
 ['重要且逾期',-4,true,3,'08:00',false,true],
 ['普通明日项已推迟',1,false,1,'11:00',false,false],
 ['普通明日项多次推迟',1,false,3,'14:00',false,false],
 ['临睡前不再提示普通明日项',1,false,2,'21:59',false,false],
 ['仍在延后期',0,true,1,'10:30',true,false],
 ['静默起点',0,true,0,'22:00',false,false],
 ['清晨',-1,true,0,'07:59',false,false],
 ['后天任务',2,false,0,'09:00',false,false],
 ['明天但今晚仍想处理',1,false,1,'19:00',false,true]
];
for(const adaptive of [false,true]){
 let shown=0,extra=0,missed=0,critical=0;
 const misses:string[]=[];
 for(const [label,days,important,deferrals,time,muted,expected] of cases){
   const allowed=!muted&&!quiet(time,defaults)&&days<=1;
   const visible=allowed&&(!adaptive||priority(days,important,deferrals).highlight);
   if(visible)shown++;
   if(visible&&!expected)extra++;
   if(!visible&&expected){
     missed++;misses.push(label);
     if(important||days<=0)critical++;
   }
 }
 console.log(adaptive?'分级策略':'固定日期',{samples:cases.length,shown,extra,missed,critical,misses});
 assert.equal(critical,0);
}
