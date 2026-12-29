import { mkdirSync } from 'node:fs';
import { Journal, today } from './store.js';
import { brief } from './brief.js';

const [cmd='brief',a,...parts] = process.argv.slice(2);
const rest=parts.join(' ');
const demo = cmd==='demo';
if(!demo) mkdirSync('.obrit',{recursive:true});
const db = new Journal(demo?':memory:':'.obrit/journal.db');
try {
  if(demo) {
    const id=db.add('整理项目演示',today());
    db.update(id,'已跑通测试，下一步录制演示');
    db.remember('提醒方式','相同目标一天只提醒一次');
  }
  switch(cmd) {
    case 'add': console.log('已创建目标 #' + db.add(rest,a)); break;
    case 'note': if(!rest) throw Error('请输入进度'); db.update(Number(a),rest); break;
    case 'done': db.update(Number(a)); break;
    case 'remember': db.remember(a,rest); break;
    case 'forget': db.forget(a); break;
    case 'watch':
    case 'check': {
      const check=()=>{for(const goal of db.check()) console.log('临近或已过截止日 ·',goal.due,goal.title);};
      check();
      if(cmd==='watch'){
        console.log('正在本地检查目标，每分钟一次。按 Ctrl+C 结束。');
        await new Promise<void>(resolve=>{
          const timer=setInterval(check,60000);
          process.once('SIGINT',()=>{clearInterval(timer);resolve();});
        });
      }
      break;
    }
    case 'demo':
    case 'brief': {
      const result=await brief(db);
      console.log(result.text,'\n[Pi · 模拟模型 · 工具]',result.events.join(', '));
      break;
    }
    default: throw Error('支持 demo | add 日期 目标 | note 编号 进度 | done 编号 | remember 键 值 | forget 键 | brief | check | watch');
  }
} catch(e) {
  console.error(e instanceof Error?e.message:e);
  process.exitCode=1;
} finally { db.close(); }
